// F12 Abschnitt E (entwurf/funktionen/F12-mcp2.md §E, „E – Tests“ 1–5): Live-Modus mit Zeiger. Node mit WASM-Kern, echtem
// Verteiler und einer Attrappen-Bühne (zählt die geplanten Zeiten, wartet nicht):
//   1 Vorspiel – Knopf + 3 Picks, ohne Knopf Suchfeld + getippter Name, Budgets nach Tempo, Stapel
//   2 Pause/Stopp/Freigabe, Auto-Pause bleibt bis „Weiter“, Louis' Änderungen im Ergebnis
//   3 „Bis hier zurück“ (neuer Verlaufsschritt, Rückfrage bei Louis' Schritten, Fern-Sperre), Auftrag, Alles zurück
//   4 Methoden live.*, Louis' Wahl gewinnt, Notiz, Übergabe (Wahl, Frist, später), Tokens in allen Farbwelten
// Der E2E-Teil (Zeiger am Knopf, Esc, Anordnungen) steht in e2e/live.spec.ts.
//   node scripts/live-test.ts [--kern=nativ]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { regionenStarten } from "../src/app/regionen.ts";
import { k, kernSetzen, mitHerkunft, stand, uebernehmen, verlaufEintraege, zustand } from "../src/app/zustand.ts";
import { katalogAnmelden } from "../src/befehle/katalog.ts";
import { FARBWELT, FARBWELT_LISTE } from "../src/stil/farbwelten.ts";
import { AGENT_FARBE } from "../src/app/ansicht/pruefbild.ts";
import {
  type Buehne,
  dreiStopps,
  type Etappe,
  etappenPlanen,
  liveAllesZurueck,
  liveAuftragSchritte,
  liveAuftragSetzen,
  liveBeenden,
  liveEsc,
  liveFreigabeAntwort,
  liveFreigabeFrage,
  liveFreigeben,
  liveGestoppt,
  liveKonfigSetzen,
  liveLesen,
  liveNutzerEingriff,
  livePause,
  livePauseSetzen,
  liveSchritte,
  liveStarten,
  liveStopp,
  liveUebergabe,
  liveUebergabeWaehlen,
  liveVerteilerHaken,
  liveWeiter,
  liveZurueck,
  type Rechteck,
  TEMPO,
  tippenPlanen,
  zurueckPlan,
  ZEITEN,
} from "../src/fern/live.ts";
import { methodenBefehlAnmelden } from "../src/fern/methoden-befehl.ts";
import { methodenLiveAnmelden } from "../src/fern/methoden-live.ts";
import { methodenStapelAnmelden } from "../src/fern/methoden-stapel.ts";
import { ereignisseWarten } from "../src/fern/ereignisse.ts";
import { methodenSzeneAnmelden } from "../src/fern/methoden-szene.ts";
import type { LiveBild, Vec3 } from "../src/fern/protokoll.ts";
import { ausfuehren, fernBelegt, type FernKontext, type LiveVorspielPlan } from "../src/fern/verteiler.ts";
import type { KernV2 } from "../src/kern2/protokoll.ts";
import { mitObjekt, type SzObjekt } from "../src/szene/szene.ts";
import { grundwerkzeugeAnmelden } from "../src/werkzeuge/grundwerkzeuge.ts";
import { EINS } from "../src/werkzeuge/mathe.ts";

const kernArt = process.argv.find((a) => a.startsWith("--kern="))?.split("=")[1] ?? "wasm";
async function kernLaden(): Promise<KernV2> {
  if (kernArt === "nativ") return (await import(new URL("../../native/kern2/index.mjs", import.meta.url).href)).erzeugeNativKern();
  const { setOC } = await import("replicad");
  setOC(await (await import("replicad-opencascadejs")).default({ print: () => {} }));
  return new (await import("../src/kern2/wasm/wasmkern.ts")).WasmKern();
}
kernSetzen(await kernLaden());
katalogAnmelden();
grundwerkzeugeAnmelden();
(await import("../src/werkzeuge/transform.ts")).transformAnmelden();
regionenStarten();
(await import("../src/app/ebenen.ts")).ebenenStarten();
methodenSzeneAnmelden();
methodenBefehlAnmelden();
methodenStapelAnmelden();
methodenLiveAnmelden();

let n = 0;
const test = async (name: string, f: () => Promise<void> | void) => {
  await f();
  n++;
  console.log(`✓ ${name}`);
};
const schlaf = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ── Attrappen-Bühne ──────────────────────────────────────────────────────────────────────────────────────
// Zählt, was ein Vorspiel täte: die Etappen und ihre geplante Dauer. `halten` lässt eine Etappe warten (Louis greift ein).
class Attrappe implements Buehne {
  knoepfe = new Map<string, Rechteck>([["koerper.quader", { x: 100, y: 20, b: 80, h: 30 }]]);
  sucheRect: Rechteck | null = { x: 300, y: 10, b: 200, h: 30 };
  felder: ((id: string) => Rechteck | null) = (id) => ({ x: 20, y: 500 + id.length, b: 70, h: 24 });
  log: Etappe[] = [];
  enden = 0;
  folgen: string[][] = [];
  sparsam = false;
  halten: (() => Promise<void>) | null = null;
  get ms() {
    return this.log.reduce((s, e) => s + e.ms, 0);
  }
  knopf = (id: string) => this.knoepfe.get(id) ?? null;
  suche = () => this.sucheRect;
  feld = (id: string) => this.felder(id);
  projizieren = (p: Vec3) => ({ x: 400 + p[0] * 3, y: 300 - p[1] * 3 });
  reduzierteBewegung = () => this.sparsam;
  async ausfuehren(e: Etappe, signal: AbortSignal) {
    signal.throwIfAborted();
    this.log.push(e);
    if (this.halten) {
      const h = this.halten;
      this.halten = null;
      // wie die echte Bühne: ein Abbruch beendet auch das Warten
      await Promise.race([h(), new Promise<never>((_, nein) => signal.addEventListener("abort", () => nein(signal.reason), { once: true }))]);
    }
  }
  ende() {
    this.enden++;
  }
  kameraFolgen = (ids: readonly string[]) => void this.folgen.push([...ids]);
}
const arten = (b: Attrappe) => b.log.map((e) => e.art);

const kontext = (name = "formwerk-mcp/claude-code"): FernKontext => ({ methode: "test", signal: new AbortController().signal, client: { id: 1, name, cwd: null }, zeitlimitMs: 0 });
const fernSchritt = (name: string, f: () => Parameters<typeof uebernehmen>[1]) => mitHerkunft({ quelle: "fern", client: "formwerk-mcp/claude-code" }, () => uebernehmen(name, f()));
let zaehler = 0;
async function quader(name: string, ecke: Vec3 = [zaehler++ * 30, 0, 0]): Promise<SzObjekt> {
  const z = zustand.peek();
  const handle = (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse: [20, 20, 10] } })).koerper;
  const o = { id: `l${Math.random().toString(36).slice(2, 9)}`, name, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as unknown as SzObjekt;
  fernSchritt(`${name} anlegen`, () => ({ szene: mitObjekt(z.szene, o), auswahl: z.auswahl }));
  return o;
}
const neueSzene = () => ausfuehren("projekt.neu", { verwerfen: true }, kontext());
const punkte = (anzahl: number): Vec3[] => Array.from({ length: anzahl }, (_, i) => [i * 5, i * 2, 0]);
const planFase = (anzahl = 20, extra: Partial<LiveVorspielPlan> = {}): LiveVorspielPlan => ({ befehl: "bearbeiten.fase", name: "Fase", erklaerung: `Fase · abstand 1 · ${anzahl} Kanten`, punkte: punkte(anzahl), hervor: { objekte: [], flaechen: [], kanten: [["x", [1, 2, 3]]] }, ...extra });
const umgebung = (b: Attrappe) => b;

// ══ 1: Vorspiel ══════════════════════════════════════════════════════════════════════════════════════════

await test("dreiStopps: erster, mittlerer, letzter; höchstens 3", () => {
  assert.deepEqual(dreiStopps([1, 2, 3, 4, 5, 6, 7]), [1, 4, 7]);
  assert.deepEqual(dreiStopps([1, 2]), [1, 2]);
  assert.deepEqual(dreiStopps([]), []);
  assert.equal(dreiStopps(punkte(20)).length, 3);
});

await test("Vorspiel für bearbeiten.fase mit 20 Kanten: Knopf (gleiten, klick) + 3 Picks, Kanten leuchten", () => {
  const b = new Attrappe();
  b.knoepfe.set("bearbeiten.fase", { x: 400, y: 100, b: 60, h: 40 });
  const { etappen } = etappenPlanen(planFase(), "normal", umgebung(b), TEMPO.normal.budgetMs);
  assert.deepEqual(etappen.map((e) => e.art), ["gleiten", "klick", "gleiten", "leuchten", "gleiten", "gleiten", "warten"]);
  const [g0, kl] = etappen as [Extract<Etappe, { art: "gleiten" }>, Extract<Etappe, { art: "klick" }>];
  assert.deepEqual(g0.nach, { x: 430, y: 120 }, "Mitte des Knopfs");
  assert.deepEqual(kl.ziel, b.knoepfe.get("bearbeiten.fase"));
  assert.equal(etappen.filter((e) => e.art === "gleiten").length, 4, "Knopf + 3 Picks");
  const picks = etappen.filter((e) => e.art === "gleiten").slice(1) as Extract<Etappe, { art: "gleiten" }>[];
  assert.deepEqual(picks.map((p) => p.nach), [b.projizieren([0, 0, 0]), b.projizieren([45, 18, 0]), b.projizieren([95, 38, 0])], "erster, mittlerer, letzter Punkt");
});

await test("ohne sichtbaren Knopf: Suchfeld, getippter Name, Trefferzeile leuchtet, Klick – ohne Suche gar nichts", () => {
  const b = new Attrappe();
  const { etappen } = etappenPlanen(planFase(), "normal", umgebung(b), TEMPO.normal.budgetMs);
  assert.deepEqual(etappen.slice(0, 4).map((e) => e.art), ["gleiten", "tippen", "treffer", "klick"]);
  const t = etappen[1] as Extract<Etappe, { art: "tippen" }>;
  assert.equal(t.text, "Fase");
  assert.deepEqual(t.ziel, b.sucheRect);
  b.sucheRect = null;
  const ohne = etappenPlanen(planFase(), "normal", umgebung(b), TEMPO.normal.budgetMs).etappen;
  assert.ok(!ohne.some((e) => e.art === "tippen" || e.art === "treffer"), "kein Anker, kein Werkzeug-Teil");
  assert.equal(ohne.filter((e) => e.art === "gleiten").length, 3, "die Picks bleiben");
  const roh = etappenPlanen(planFase(20, { ohneWerkzeug: true }), "normal", umgebung(new Attrappe()), TEMPO.normal.budgetMs).etappen;
  assert.ok(!roh.some((e) => e.art === "tippen" || e.art === "klick"), "ohneWerkzeug: nur Picks");
});

await test("Budget: Normal ≤ 2,5 s, Lernen ≤ 12 s, Schnell ≤ 1 s, Sofort 0 ms (alles springt); Lernen nennt Erklärung und Katalogtext", () => {
  const b = new Attrappe();
  for (const t of ["lernen", "normal", "schnell"] as const) {
    for (const mitSuche of [false, true]) {
      b.sucheRect = mitSuche ? { x: 300, y: 10, b: 200, h: 30 } : null;
      const { gesamtMs, etappen } = etappenPlanen(planFase(20, { tippt: true }), t, umgebung(b), TEMPO[t].budgetMs);
      assert.ok(gesamtMs <= TEMPO[t].budgetMs * 0.7 + 1, `${t}: ${gesamtMs} > 70 % von ${TEMPO[t].budgetMs} (Rest für die Zahlen)`);
      assert.ok(etappen.length > 0);
    }
  }
  b.sucheRect = { x: 300, y: 10, b: 200, h: 30 };
  const normal = etappenPlanen(planFase(20), "normal", umgebung(b), TEMPO.normal.budgetMs);
  assert.ok(normal.gesamtMs <= 2500, `Normal ${normal.gesamtMs} ms`);
  b.knoepfe.set("bearbeiten.fase", { x: 1, y: 1, b: 40, h: 40 });
  const eng = etappenPlanen(planFase(20), "normal", umgebung(b), 600);
  assert.ok(eng.gesamtMs <= 600 && eng.gesamtMs > 0, `Wege kürzer: ${eng.gesamtMs} ms`);
  const sofort = etappenPlanen(planFase(20), "sofort", umgebung(b), 0);
  assert.equal(sofort.gesamtMs, 0);
  assert.ok(sofort.etappen.some((e) => e.art === "klick"), "der Zeiger springt mit Welle");
  const lernen = etappenPlanen(planFase(20, { beschreibung: "Kanten brechen" }), "lernen", umgebung(b), TEMPO.lernen.budgetMs);
  const w = lernen.etappen.at(-1) as Extract<Etappe, { art: "warten" }>;
  assert.equal(w.art, "warten");
  assert.match(w.text ?? "", /Fase · abstand 1 · 20 Kanten – Kanten brechen/);
  assert.ok(!(etappenPlanen(planFase(), "normal", umgebung(b), 2500).etappen.at(-1) as { text?: string }).text, "nur Lernen erklärt");
});

await test("Zahlen tippen: höchstens 2 Felder, Zeichen für Zeichen nach Tempo, Budget gilt; Sofort 0", () => {
  const f = [
    { id: "breite", ziel: { x: 10, y: 10, b: 60, h: 20 } },
    { id: "tiefe", ziel: { x: 80, y: 10, b: 60, h: 20 } },
    { id: "hoehe", ziel: { x: 150, y: 10, b: 60, h: 20 } },
  ];
  const r = tippenPlanen(f, ["60", "40", "5"], "normal", 1000);
  assert.equal(r.etappen.filter((e) => e.art === "tippen").length, 2, "höchstens 2 Felder");
  assert.deepEqual(r.etappen.filter((e) => e.art === "tippen").map((e) => (e as { text: string }).text), ["60", "40"]);
  assert.equal(Math.round((r.etappen.find((e) => e.art === "tippen") as { ms: number }).ms), Math.ceil((2 / 25) * 1000));
  assert.ok(r.gesamtMs <= 1000);
  assert.equal(tippenPlanen(f, ["60", "40"], "sofort", 0).gesamtMs, 0);
  const lang = tippenPlanen(f, ["123456789012", "123456789012"], "lernen", 600);
  assert.ok(lang.gesamtMs <= 600, "zu langsam → gekürzt");
});

await test("Vorspiel am Verteiler-Haken: Knopf und Picks laufen über die Bühne, Budget wird verbraucht, am Ende räumt die Bühne ab", async () => {
  const b = new Attrappe();
  liveStarten(b);
  const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  await a.kx.live!.vorspiel(planFase(20, { befehl: "koerper.quader" }));
  assert.deepEqual(arten(b).slice(0, 2), ["gleiten", "klick"]);
  assert.equal(b.log.filter((e) => e.art === "gleiten").length, 4);
  assert.ok(b.ms <= TEMPO.normal.budgetMs, `${b.ms} ms`);
  assert.equal(b.enden, 1);
  // Zeiger aus: kein Vorspiel
  liveKonfigSetzen({ zeiger: false }, "fern");
  b.log.length = 0;
  await a.kx.live!.vorspiel(planFase());
  assert.equal(b.log.length, 0, "Zeiger aus");
  a.ende({});
  liveBeenden();
});

await test("Stapel mit 7 Schritten: ≤ 1 s je Schritt, ≤ 8 s zusammen; ein langer Stapel spielt den Rest ohne Vorspiel (steht trotzdem in der Leiste)", async () => {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  const folge = async (anzahl: number) => {
    const a = liveVerteilerHaken.beginnen(kontext(), "stapel.ausfuehren", { name: "Halter", schritte: Array.from({ length: anzahl }, () => ({})) }, []);
    const proSchritt: number[] = [];
    for (let i = 0; i < anzahl; i++) {
      const vorher = b.ms;
      await a.kx.live!.schritt({ text: `Schritt ${i + 1}`, index: i, von: anzahl });
      await a.kx.live!.vorspiel(planFase(20, { tippt: false }));
      proSchritt.push(b.ms - vorher);
      await quader(`Teil ${i + 1}`);
    }
    a.ende({});
    return proSchritt;
  };
  const sieben = await folge(7);
  assert.ok(sieben.every((ms) => ms <= TEMPO.normal.stapelSchrittMs), `Schritte ${sieben.join(", ")}`);
  assert.ok(b.ms <= TEMPO.normal.stapelGesamtMs, `Stapel ${b.ms} ms > 8 s`);
  assert.ok(sieben.every((ms) => ms > 0), "alle 7 Schritte spielen etwas vor");
  assert.equal(liveSchritte.value.at(-1)!.teile!.length, 7, "alle Schritte stehen in der Leiste");
  b.log.length = 0;
  const zwoelf = await folge(12);
  assert.ok(b.ms <= TEMPO.normal.stapelGesamtMs, `Stapel ${b.ms} ms`);
  assert.equal(zwoelf.slice(0, 5).every((ms) => ms > 0), true);
  assert.equal(zwoelf.at(-1), 0, "Budget leer: der letzte Schritt läuft ohne Vorspiel");
  assert.equal(liveSchritte.value.at(-1)!.teile!.length, 12, "…und steht trotzdem in der Leiste");
  liveBeenden();
});

await test("Vorspiel über befehl.ausfuehren (echter Verteiler): Knopf, Picks und die getippten Zahlen „60“ „40“ erscheinen vor dem Übernehmen", async () => {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  const r = (await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "60 40", "5"], notiz: "Grundplatte" }, kontext())) as { ok: boolean; status: string };
  assert.equal(r.status, "fertig");
  assert.deepEqual(arten(b).slice(0, 2), ["gleiten", "klick"], "Knopf koerper.quader");
  assert.equal((b.log[0] as { text?: string }).text, "Quader");
  const getippt = b.log.filter((e) => e.art === "tippen") as Extract<Etappe, { art: "tippen" }>[];
  assert.deepEqual(getippt.map((t) => t.text), ["60", "40"]);
  assert.ok(getippt.every((t) => t.feld), "in Feldern der Leiste");
  assert.ok(b.ms <= TEMPO.normal.budgetMs, `${b.ms} ms`);
  const s = liveSchritte.value.at(-1)!;
  assert.equal(s.name, "Quader");
  assert.equal(s.notiz, "Grundplatte");
  assert.equal(s.status, "ok");
  assert.equal(s.client, "Claude");
  liveBeenden();
});

// ══ 2: Louis' Vorrang ════════════════════════════════════════════════════════════════════════════════════

await test("Pause: der nächste ändernde Aufruf wartet bis „Weiter“; ohne Weiter nach der Frist `pausiert`; lesen läuft immer", async () => {
  const alt = ZEITEN.pauseMaxMs;
  ZEITEN.pauseMaxMs = 400;
  liveStarten(new Attrappe());
  await neueSzene();
  livePauseSetzen("louis");
  assert.equal(liveLesen().pausiert, true);
  assert.equal(fernBelegt.value, null, "wartend ist nichts belegt – Louis arbeitet frei");
  const t0 = Date.now();
  const lauf = ausfuehren("auswahl.setzen", { objekte: [] }, kontext());
  const lesen = await ausfuehren("szene.lesen", {}, kontext());
  assert.ok(lesen, "lesende Aufrufe laufen immer");
  await schlaf(120);
  liveWeiter();
  await lauf;
  assert.ok(Date.now() - t0 >= 110, "wartete bis Weiter");
  // ohne Weiter
  livePauseSetzen("louis");
  const t1 = Date.now();
  await assert.rejects(() => ausfuehren("auswahl.setzen", { objekte: [] }, kontext()), (e: { kuerzel?: string; daten?: { hinweis?: string } }) => e.kuerzel === "pausiert" && /warten/.test(String(e.daten?.hinweis)));
  assert.ok(Date.now() - t1 >= 380 && Date.now() - t1 < 1500);
  liveWeiter();
  ZEITEN.pauseMaxMs = alt;
  liveBeenden();
});

await test("Stopp: der laufende Aufruf bricht ab, danach `gestoppt` bei jedem ändernden Aufruf, lesen geht, live.freigeben kommt durch das Gate", async () => {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  let frei!: () => void;
  b.halten = () => new Promise<void>((r) => (frei = r));
  const spiel = a.kx.live!.vorspiel(planFase(20, { befehl: "koerper.quader" }));
  spiel.catch(() => {});
  await schlaf(20);
  liveStopp();
  frei();
  await assert.rejects(spiel, (e: { grund?: string }) => e.grund === "live_stopp"); // nicht „nutzer“: Stopp setzt zurück (M2)
  assert.equal(a.kx.signal.aborted, true, "der laufende Aufruf ist abgebrochen");
  assert.equal(liveGestoppt.value, true);
  a.fehler(new Error("x"));
  await assert.rejects(() => ausfuehren("auswahl.setzen", { objekte: [] }, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "gestoppt");
  await assert.rejects(() => ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: [] }, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "gestoppt");
  assert.ok(await ausfuehren("szene.lesen", {}, kontext()), "lesen läuft");
  assert.equal(((await ausfuehren("live.lesen", {}, kontext())) as LiveBild).gestoppt, true);
  // verlauf.zuruecksetzen ist ausgenommen (Aufräumen nach einem Stopp): er scheitert an der Marke, nicht am Gate
  await assert.rejects(() => ausfuehren("verlauf.zuruecksetzen", { marke: "gibtsnicht" }, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "nicht_gefunden");
  // 1.0: live.freigeben fragt Louis in der Leiste – erst sein Ja gibt frei
  const frage = ausfuehren("live.freigeben", {}, kontext());
  await schlaf(10);
  assert.equal(liveFreigabeFrage.value?.client, "Claude", "die Leiste fragt Louis");
  assert.equal(liveGestoppt.value, true, "noch gestoppt, bis Louis antwortet");
  liveFreigabeAntwort(true);
  const l = (await frage) as LiveBild;
  assert.equal(l.gestoppt, false);
  assert.equal(liveFreigabeFrage.value, null, "Frage weg");
  assert.ok(await ausfuehren("auswahl.setzen", { objekte: [] }, kontext()));
  liveBeenden();
});

await test("live.freigeben (1.0): Nein → gestoppt bleibt; keine Antwort → gestoppt nach der Frist; „Claude darf weiter“ beantwortet die Frage; nicht gestoppt → sofort", async () => {
  liveStarten(new Attrappe());
  assert.equal(((await ausfuehren("live.freigeben", {}, kontext())) as LiveBild).gestoppt, false, "nicht gestoppt: keine Frage");
  assert.equal(liveFreigabeFrage.value, null);
  liveStopp();
  const nein = ausfuehren("live.freigeben", {}, kontext());
  await schlaf(10);
  liveFreigabeAntwort(false);
  await assert.rejects(nein, (e: { kuerzel?: string; message?: string }) => e.kuerzel === "gestoppt" && /Nein/.test(String(e.message)));
  assert.equal(liveGestoppt.value, true);
  assert.equal(liveFreigabeFrage.value, null);
  const alt = ZEITEN.freigabeMs;
  ZEITEN.freigabeMs = 2100; // Frist = 100 ms (2 s Reserve vor der Frist des Aufrufs)
  const t0 = Date.now();
  await assert.rejects(() => ausfuehren("live.freigeben", {}, kontext()), (e: { kuerzel?: string; message?: string }) => e.kuerzel === "gestoppt" && /nicht geantwortet/.test(String(e.message)));
  assert.ok(Date.now() - t0 >= 90 && Date.now() - t0 < 1500, `Frist ${Date.now() - t0} ms`);
  assert.equal(liveFreigabeFrage.value, null, "Frage nach der Frist weg");
  ZEITEN.freigabeMs = alt;
  const knopf = ausfuehren("live.freigeben", {}, kontext());
  await schlaf(10);
  liveFreigeben("louis"); // „Claude darf weiter“ in der Leiste
  assert.equal(((await knopf) as LiveBild).gestoppt, false);
  liveBeenden();
  // Ohne Fenster (unsichtbare Instanz) gibt es keine Bühne: frei ohne Frage
  liveGestoppt.value = true;
  assert.equal(((await ausfuehren("live.freigeben", {}, kontext())) as LiveBild).gestoppt, false);
});

await test("Auto-Pause: Louis' Klick friert das Vorspiel ein und es bleibt auch nach langer Ruhe stehen – erst „Weiter“ lässt es laufen; Esc bricht ab", async () => {
  const b = new Attrappe();
  liveStarten(b);
  assert.equal(liveNutzerEingriff(), false, "nichts zu unterbrechen");
  const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  let frei!: () => void;
  b.halten = () => new Promise<void>((r) => (frei = r));
  let fertig = false;
  const spiel = a.kx.live!.vorspiel(planFase(20, { befehl: "koerper.quader" })).then(() => (fertig = true));
  await schlaf(20);
  assert.equal(liveNutzerEingriff(), true, "Klick während des Vorspiels");
  assert.equal(livePause.value?.grund, "auto");
  assert.equal(liveLesen().grund, "auto");
  frei();
  await schlaf(300); // „10 s Ruhe“: es gibt kein Weiterlaufen nach Ruhe
  assert.equal(fertig, false, "bleibt angehalten");
  assert.equal(fernBelegt.value, null);
  const logVorher = b.log.length;
  await schlaf(100);
  assert.equal(b.log.length, logVorher, "kein Zeigerweg mehr");
  liveWeiter();
  await spiel;
  assert.equal(fertig, true);
  assert.ok(b.log.length > logVorher);
  a.ende({});
  // Esc bricht ein Vorspiel ab
  const a2 = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  b.halten = () => new Promise<void>(() => {});
  const spiel2 = a2.kx.live!.vorspiel(planFase(20, { befehl: "koerper.quader" }));
  spiel2.catch(() => {});
  await schlaf(20);
  assert.equal(liveEsc(), true);
  await assert.rejects(spiel2, (e: { grund?: string }) => e.grund === "nutzer");
  assert.equal(liveEsc(), false, "nichts mehr zu brechen");
  liveBeenden();
});

await test("Auto-Pause mit Änderung von Louis: das Ergebnis nennt sie („Louis hat … Stand a → b“); ohne Änderung nichts", async () => {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  const p = await quader("Platte");
  const mit = async (aendern: boolean) => {
    const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
    let frei!: () => void;
    b.halten = () => new Promise<void>((r) => (frei = r));
    const spiel = a.kx.live!.vorspiel(planFase(5, { befehl: "koerper.quader" }));
    await schlaf(20);
    liveNutzerEingriff();
    const vor = stand.peek();
    if (aendern) uebernehmen("Verschieben", { szene: mitObjekt(zustand.peek().szene, { ...p, name: "Platte (Louis)" } as SzObjekt), auswahl: zustand.peek().auswahl });
    frei();
    await schlaf(30);
    liveWeiter();
    await spiel;
    return { r: a.ende({ ok: true, warnungen: ["alt"] }) as { warnungen: string[] }, vor, nach: stand.peek() };
  };
  const ohne = await mit(false);
  assert.deepEqual(ohne.r.warnungen, ["alt"], "nichts geändert, nichts gemeldet");
  const ja = await mit(true);
  assert.equal(ja.r.warnungen.length, 2);
  assert.match(ja.r.warnungen[0]!, new RegExp(`Louis hat zwischendurch gearbeitet: „Verschieben“ \\(Stand ${ja.vor} → ${ja.nach}\\)`));
  assert.equal(ja.r.warnungen[1], "alt");
  liveBeenden();
});

await test("Der gehaltene Aufruf der Schlange: Stopp lässt auch die wartenden nicht mehr durch; ein gehaltener Aufruf nennt Louis' Änderungen", async () => {
  const alt = ZEITEN.pauseMaxMs;
  ZEITEN.pauseMaxMs = 2000;
  liveStarten(new Attrappe());
  await neueSzene();
  const p = await quader("Platte");
  livePauseSetzen("louis");
  const lauf = ausfuehren("auswahl.setzen", { objekte: [] }, kontext()) as Promise<{ warnungen?: string[] }>;
  await schlaf(30);
  uebernehmen("Louis rückt die Platte", { szene: mitObjekt(zustand.peek().szene, { ...p, name: "Platte 2" } as SzObjekt), auswahl: zustand.peek().auswahl });
  liveWeiter();
  const r = await lauf;
  assert.equal(r.warnungen?.length, 1);
  assert.match(r.warnungen![0]!, /^Louis hat zwischendurch gearbeitet: „Louis rückt die Platte“ \(Stand \d+ → \d+\) – Bezüge prüfen$/);
  livePauseSetzen("louis");
  const wartend = ausfuehren("auswahl.setzen", { objekte: [] }, kontext());
  wartend.catch(() => {});
  await schlaf(30);
  liveStopp();
  await assert.rejects(wartend, (e: { kuerzel?: string }) => e.kuerzel === "gestoppt");
  ZEITEN.pauseMaxMs = alt;
  liveBeenden();
});

// ══ 3: Schritte, zurück, Auftrag ═════════════════════════════════════════════════════════════════════════

await test("Schritte aus dem Verlauf: nur Fern-Schritte, nicht Louis' und keine reine Auswahl; Stapel mit Teilschritten, Fehler mit Text", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await quader("Louis-Box"); // Herkunft fern (Helfer) ohne Aufruf: erfasst als Schritt ohne Aufruf
  const vorher = liveSchritte.value.length;
  uebernehmen("Louis tut etwas", { szene: zustand.peek().szene, auswahl: { objekte: [], teile: [] } }); // gleiche Szene → kein Schritt
  mitHerkunft({ quelle: "nutzer" }, () => uebernehmen("Louis rückt", { szene: mitObjekt(zustand.peek().szene, { ...(zustand.peek().szene.objekte.values().next().value as SzObjekt), name: "L" } as SzObjekt), auswahl: zustand.peek().auswahl }));
  assert.equal(liveSchritte.value.length, vorher, "Louis' Schritte stehen nicht in Claudes Leiste");
  const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  a.fehler(new Error("Die Höhe darf nicht 0 sein"));
  const f = liveSchritte.value.at(-1)!;
  assert.equal(f.status, "fehler");
  assert.match(f.fehler ?? "", /Höhe/);
  liveBeenden();
});

await test("„Bis hier zurück“ über drei Claude-Schritte: neuer Verlaufsschritt mit dem Zustand nach Schritt 1 (selbst rückgängig); Louis' Schritt dahinter → Rückfrage", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await quader("A");
  await quader("B");
  await quader("C");
  const s = liveSchritte.value;
  assert.deepEqual(s.map((x) => x.name), ["A anlegen", "B anlegen", "C anlegen"]);
  const jetzt3 = zustand.peek();
  const z0 = verlaufEintraege().eintraege.length;
  const r = liveZurueck(s[0]!);
  assert.deepEqual(r, { ok: true, name: "A anlegen" });
  assert.deepEqual([...zustand.peek().szene.objekte.values()].map((o) => o.name), ["A"], "Zustand nach Schritt 1");
  const v = verlaufEintraege();
  assert.equal(v.eintraege.length, z0 + 1, "ein NEUER Verlaufsschritt");
  assert.equal(v.eintraege[v.aktuell]!.name, "Zurück zu: A anlegen");
  assert.notEqual(v.eintraege[v.aktuell]!.quelle, "fern", "Louis' Schritt");
  // selbst wieder rückgängig zu machen
  const { rueckgaengig } = await import("../src/app/zustand.ts");
  rueckgaengig();
  assert.equal(zustand.peek(), jetzt3, "Strg+Z bringt alles zurück");
  // Louis arbeitet, dann zurück zu Schritt 1: Rückfrage mit seinem Schritt
  mitHerkunft({ quelle: "nutzer" }, () => uebernehmen("Louis dreht B", { szene: mitObjekt(zustand.peek().szene, { ...([...zustand.peek().szene.objekte.values()][1] as SzObjekt), name: "B (Louis)" } as SzObjekt), auswahl: zustand.peek().auswahl }));
  const frage = liveZurueck(s[0]!);
  assert.equal(frage.ok, false);
  assert.deepEqual((frage as { louis?: string[] }).louis, ["Louis dreht B"]);
  assert.equal([...zustand.peek().szene.objekte.values()].length, 3, "ohne Bestätigung nichts geändert");
  assert.deepEqual(liveZurueck(s[0]!, { bestaetigt: true }), { ok: true, name: "A anlegen" });
  // Fern-Sperre der Verlaufsleiste gilt auch hier
  fernBelegt.value = { client: "formwerk-mcp/claude-code", methode: "befehl.ausfuehren" };
  const g = liveZurueck(s[1]!, { bestaetigt: true });
  assert.equal(g.ok, false);
  assert.equal((g as { gesperrt?: boolean }).gesperrt, true);
  fernBelegt.value = null;
  liveBeenden();
});

await test("zurueckPlan rein: Teilschritt eines Stapels wird gefunden, ein unbekannter/alter Zustand ist „nicht mehr im Verlauf“", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const a = liveVerteilerHaken.beginnen(kontext(), "stapel.ausfuehren", { name: "Halter", schritte: [{}, {}, {}] }, []);
  const { markeSetzen, markeZusammenfassen } = await import("../src/app/zustand.ts");
  const m = markeSetzen({ name: "Halter" });
  await quader("P1");
  await quader("P2");
  await quader("P3");
  mitHerkunft({ quelle: "fern", client: "formwerk-mcp/claude-code" }, () => markeZusammenfassen(m, "Halter"));
  a.ende({});
  const eltern = liveSchritte.value.at(-1)!;
  assert.equal(eltern.stapel, true);
  assert.equal(eltern.teile!.length, 3);
  assert.equal(eltern.status, "ok");
  const v = verlaufEintraege();
  assert.equal(v.eintraege.filter((e) => e.teil).length, 1, "ein Eintrag mit Teilschritten");
  const plan = zurueckPlan(v.eintraege, v.aktuell, eltern.teile![0]!.zustand!.deref(), "P1 anlegen");
  assert.equal(plan.ok, true, JSON.stringify(plan));
  const r = liveZurueck(eltern.teile![0]!);
  assert.equal(r.ok, true);
  assert.deepEqual([...zustand.peek().szene.objekte.values()].map((o) => o.name), ["P1"]);
  // Zustand, den es nicht mehr gibt
  assert.deepEqual(zurueckPlan(v.eintraege, v.aktuell, undefined, "x"), { ok: false, grund: "Der Zustand ist nicht mehr im Verlauf (zu alt oder gekürzt)" });
  assert.equal(zurueckPlan(v.eintraege, v.aktuell, { szene: zustand.peek().szene, auswahl: zustand.peek().auswahl }, "x").ok, false);
  liveBeenden();
});

await test("Auftrag: Titel, Schrittzähler, „Fertig: n Schritte“ und „Alles zurück“ zum Zustand vor dem Auftrag", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await quader("Alt");
  const vor = zustand.peek();
  liveAuftragSetzen({ titel: "Handyhalter 78 mm" });
  assert.equal(liveLesen().auftrag, "Handyhalter 78 mm");
  await quader("Neu 1");
  await quader("Neu 2");
  liveAuftragSetzen({ fertig: true });
  const l = liveLesen();
  assert.equal(l.fertig, true);
  assert.equal(liveAuftragSchritte(), 2);
  assert.equal(liveAllesZurueck().ok, true);
  assert.deepEqual([...zustand.peek().szene.objekte.values()].map((o) => o.name), ["Alt"]);
  assert.equal(zustand.peek().szene.objekte.size, vor.szene.objekte.size);
  liveBeenden();
});

// ══ 4: Methoden, Louis' Wahl, Übergabe, Tokens ═══════════════════════════════════════════════════════════

await test("live.lesen/setzen: Louis' Wahl in der Leiste gewinnt (ignoriert), Claude darf sonst; ohne Bühne aktiv: false", async () => {
  assert.equal(((await ausfuehren("live.lesen", {}, kontext())) as LiveBild).aktiv, false, "ohne Fenster: nicht aktiv");
  const b = new Attrappe();
  liveStarten(b);
  assert.equal(liveLesen().tempo, "normal");
  const r1 = (await ausfuehren("live.setzen", { tempo: "schnell", kameraFolgen: true }, kontext())) as LiveBild & { ignoriert?: unknown[] };
  assert.equal(r1.tempo, "schnell");
  assert.equal(r1.kameraFolgen, true);
  assert.equal(r1.ignoriert, undefined);
  liveKonfigSetzen({ tempo: "lernen" }, "louis");
  const r2 = (await ausfuehren("live.setzen", { tempo: "sofort", zeiger: false }, kontext())) as LiveBild & { ignoriert?: { was: string }[] };
  assert.equal(r2.tempo, "lernen", "Louis' Wahl bleibt");
  assert.equal(r2.zeiger, false, "was er nicht gewählt hat, darf Claude");
  assert.deepEqual(r2.ignoriert?.map((x) => x.was), ["tempo"]);
  assert.deepEqual(liveLesen().louisGewaehlt, ["tempo"]);
  await assert.rejects(() => ausfuehren("live.setzen", {}, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "params");
  // prefers-reduced-motion: Sofort, solange Louis nichts gewählt hat
  liveBeenden();
  const b2 = new Attrappe();
  b2.sparsam = true;
  liveStarten(b2);
  assert.equal(liveLesen().tempo, "sofort");
  liveKonfigSetzen({ tempo: "normal" }, "louis");
  assert.equal(liveLesen().tempo, "normal", "seine Wahl gewinnt");
  liveBeenden();
});

await test("live.auftrag über den Verteiler; kameraFolgen passt neue Objekte nach dem Schritt ein", async () => {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  await ausfuehren("live.auftrag", { titel: "Test" }, kontext());
  assert.equal(liveLesen().auftrag, "Test");
  await assert.rejects(() => ausfuehren("live.auftrag", { titel: "a", fertig: true }, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "params");
  liveKonfigSetzen({ kameraFolgen: true }, "fern");
  const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  a.ende({ neu: [{ id: "abc" }, "def"] });
  assert.deepEqual(b.folgen, [["abc", "def"]]);
  liveBeenden();
});

await test("Ereignisse: Pause, Weiter, Stopp, Freigabe, Tempo erscheinen als Ereignisart live (formwerk_warten {bis: weiter})", async () => {
  liveStarten(new Attrappe());
  const { letztesEreignis } = await import("../src/fern/ereignisse.ts");
  const seit = letztesEreignis();
  livePauseSetzen("louis");
  liveWeiter();
  liveStopp();
  liveFreigeben("louis");
  const w = await ereignisseWarten({ seit, arten: ["live"], maxMs: 0 }, new AbortController().signal);
  assert.deepEqual(w.ereignisse.map((e) => e.text), ["Pausiert", "Weiter", "Gestoppt", "Claude darf weiter"]);
  assert.ok(w.ereignisse.every((e) => e.art === "live" && e.wer === "nutzer"));
  liveBeenden();
});

await test("Übergabe: Louis wählt „einfügen“ → die App führt es aus und der Aufruf antwortet; ohne Wahl nach der Frist `wartet`, die Frage bleibt und eine späte Wahl wirkt trotzdem; „später“ lässt sie stehen", async () => {
  liveStarten(new Attrappe());
  const ausgefuehrt: string[] = [];
  const { uebergabeAusfuehrerSetzen } = await import("../src/fern/live.ts");
  uebergabeAusfuehrerSetzen(async (wahl, u) => (ausgefuehrt.push(`${wahl}:${u.name}`), { neu: ["a", "b"], stand: 7 }));
  // 1) Wahl
  const lauf = ausfuehren("live.uebergabe", { pfad: "/tmp/halter.3mf", name: "Halter" }, kontext()) as Promise<{ wahl: string; neu?: string[] }>;
  await schlaf(30);
  assert.equal(liveUebergabe.value?.name, "Halter");
  assert.deepEqual(liveLesen().uebergabe, { name: "Halter", pfad: "/tmp/halter.3mf" });
  const e = await liveUebergabeWaehlen("einfuegen");
  assert.equal(e?.wahl, "einfuegen");
  const r = await lauf;
  assert.equal(r.wahl, "einfuegen");
  assert.deepEqual(r.neu, ["a", "b"]);
  assert.equal(liveUebergabe.value, null);
  // 2) ohne Wahl: wartet (Frist 1 s), die Frage bleibt
  const t0 = Date.now();
  const w = (await ausfuehren("live.uebergabe", { pfad: "/tmp/halter.3mf", name: "Halter", fristS: 1 }, kontext())) as { wahl: string };
  assert.equal(w.wahl, "wartet");
  assert.ok(Date.now() - t0 >= 950);
  assert.ok(liveUebergabe.value, "bleibt in der Leiste stehen");
  const spaet = await liveUebergabeWaehlen("oeffnen");
  assert.equal(spaet?.wahl, "oeffnen");
  assert.deepEqual(ausgefuehrt, ["einfuegen:Halter", "oeffnen:Halter"], "die App führt auch die späte Wahl aus");
  assert.equal(liveUebergabe.value, null);
  // 3) später
  const l3 = ausfuehren("live.uebergabe", { pfad: "/tmp/halter.3mf", name: "Halter" }, kontext()) as Promise<{ wahl: string }>;
  await schlaf(20);
  await liveUebergabeWaehlen("spaeter");
  assert.equal((await l3).wahl, "spaeter");
  assert.ok(liveUebergabe.value, "vertagt: bleibt");
  liveBeenden();
});

await test("Farbwelten: --agent* in tokens.css, gleich AGENT_FARBE; Schrift auf dunklem wie hellem Grund ≥ 4,5:1 in jeder Welt; weiß auf --agent-grund", () => {
  const css = readFileSync(new URL("../src/stil/tokens.css", import.meta.url), "utf8");
  const basis: Record<string, string> = {};
  for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) basis[m[1]!] = m[2]!.replace(/\/\*.*?\*\//g, "").trim();
  assert.equal(basis["--agent"], `#${AGENT_FARBE.toString(16)}`, "Zeiger- und 3D-Farbe sind dieselbe");
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const kontrast = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x! + 0.05) / (y! + 0.05);
  };
  const lies = (welt: (typeof FARBWELT_LISTE)[number], name: string): string => {
    let w = { ...basis, ...welt.tokens }[name]!;
    for (let i = 0; i < 6 && w?.startsWith("var("); i++) w = { ...basis, ...welt.tokens }[w.slice(4, -1)]!;
    return w;
  };
  assert.ok(kontrast(basis["--agent-auf"]!, basis["--agent-grund"]!) >= 4.5, "weißes Schild");
  for (const welt of FARBWELT_LISTE) {
    for (const grund of ["--bar", "--panel", "--card"]) {
      const g = lies(welt, grund);
      const t = lies(welt, "--agent-text");
      if (/^#[0-9a-f]{6}$/i.test(g)) assert.ok(kontrast(t, g) >= 4.5, `${welt.id}: --agent-text ${t} auf ${grund} ${g}: ${kontrast(t, g).toFixed(2)}`);
    }
    assert.match(lies(welt, "--agent"), /^#[0-9a-f]{6}$/i, `${welt.id}: --agent`);
  }
  assert.equal(FARBWELT.hell.tokens["--agent-text"], "#5b21b6", "auf hellem Grund dunkle Schrift");
  const live = readFileSync(new URL("../src/stil/live.css", import.meta.url), "utf8");
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(live.replace(/\/\*[\s\S]*?\*\//g, "")), "live.css nutzt keine festen Farben – nur Tokens");
});

// ══ 5: MCP – formwerk_live, Warten, unsichtbar, Übergabe, Sicherung ════════════════════════════════════════

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
const { ElicitRequestSchema } = await import("@modelcontextprotocol/sdk/types.js");
const { mcpServerBauen, UNSICHTBAR_HINWEIS } = await import("../src/fern/mcp.ts");
const { FernFehler: ClientFehler } = await import("../src/fern/client.ts");
const { FAEHIGKEITEN, FERN_PROTOKOLL, METHODEN_NAMEN } = await import("../src/fern/protokoll.ts");
const { fehlerBild } = await import("../src/fern/verteiler.ts");
const { projektBild, befehlLaufBild } = await import("../src/fern/methoden-szene.ts");
const fs = await import("node:fs");
const os = await import("node:os");
const path = await import("node:path");
import type { Verbunden } from "../src/fern/starten.ts";
import type { FernClient } from "../src/fern/client.ts";

interface Attr {
  v: Verbunden;
  gerufen: { methode: string; params: Record<string, unknown> }[];
  beendet: () => boolean;
}
// Eine „Instanz“: derselbe Prozess-Zustand, aber mit dem Modus, den der MCP sieht. Dateien schreibt die Attrappe selbst
// (projekt.speichern gehört dem Hauptprozess); ungespeichert steuert der Test.
function instanz(modus: "andocken" | "unsichtbar", o: { ungespeichert?: boolean; name?: string; sonst?: (m: string, p: Record<string, unknown>) => unknown } = {}): Attr {
  const gerufen: Attr["gerufen"] = [];
  let weg = false;
  const hallo = { app: "formwerk" as const, version: "0.0.0-test", protokoll: FERN_PROTOKOLL, pid: process.pid, methoden: [...METHODEN_NAMEN], faehigkeiten: [...FAEHIGKEITEN], oberflaeche: 2 as const, bereit: true, testmodus: true, unsichtbar: modus === "unsichtbar", kennung: null };
  const client = {
    get verbunden() {
      return !weg;
    },
    socket: "/direkt",
    hallo,
    veraltet: false,
    versionsFehler: () => new ClientFehler("version", "alt", {}),
    async aufruf(m: string, p: Record<string, unknown> = {}) {
      gerufen.push({ methode: m, params: p });
      if (o.sonst) {
        const r = o.sonst(m, p);
        if (r !== undefined) return r;
      }
      if (m === "status") return { ...hallo, clients: [], schlange: { wartend: 0, laeuft: null }, fenster: null, kern: null, projekt: { ...projektBild(), name: o.name ?? "Neues Projekt", ungespeichert: o.ungespeichert === true }, befehl: befehlLaufBild(), stand: stand.peek(), fernOffen: null, live: modus === "andocken" ? liveLesen() : null };
      if (m === "projekt.speichern") {
        fs.writeFileSync(String(p.pfad), "3mf");
        return { pfad: p.pfad, bytes: 3, objekte: zustand.peek().szene.objekte.size };
      }
      try {
        return await ausfuehren(m, p, kontext());
      } catch (e) {
        const f = fehlerBild(e);
        throw new ClientFehler(f.kuerzel, f.text, f.daten ?? {});
      }
    },
    schliessen() {},
    beiTrennung() {},
  };
  return { v: { client: client as unknown as FernClient, modus, gestartet: false, pid: null, nutzerdaten: null, beenden: async () => void (weg = true) }, gerufen, beendet: () => weg };
}
async function mcpMit(verbinden: (m: string) => Verbunden, o: { umgebung?: Record<string, string>; elicit?: (msg: string) => Record<string, unknown> | null } = {}) {
  const m = mcpServerBauen({ version: "9.9.9", log: () => {}, start: { umgebung: o.umgebung ?? {} }, verbinden: async (modus) => verbinden(modus) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "claude-code", version: "1" }, o.elicit ? { capabilities: { elicitation: {} } } : {});
  const fragen: string[] = [];
  if (o.elicit) client.setRequestHandler(ElicitRequestSchema, (r) => {
    fragen.push(r.params.message);
    const antwort = o.elicit!(r.params.message);
    return antwort ? { action: "accept", content: antwort } : { action: "decline" };
  });
  await Promise.all([m.server.connect(b), client.connect(a)]);
  const rufen = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as { content: { type: string; text?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
  return { rufen, fragen, schliessen: async () => (await client.close(), await m.trennen()) };
}
const textVon = (r: { content: { type: string; text?: string }[] }) => r.content.filter((x) => x.type === "text").map((x) => x.text).join("\n");

await test("formwerk_live: Zustand lesen, Auftrag/fertig, Tempo/Zeiger nur wie Louis es zulässt; freigeben fragt Louis in der Leiste (keine Elicitation) – Nein = bleibt gestoppt", async () => {
  liveStarten(new Attrappe());
  const fenster = instanz("andocken");
  const m = await mcpMit(() => fenster.v, { elicit: () => null });
  const l0 = await m.rufen("formwerk_live");
  assert.ok(!l0.isError, textVon(l0));
  assert.match(textVon(l0).split("\n")[0]!, /^Live: Zeiger an · Tempo normal$/);
  const l1 = await m.rufen("formwerk_live", { auftrag: "Handyhalter 78 mm" });
  assert.match(textVon(l1).split("\n")[0]!, /Auftrag „Handyhalter 78 mm“/);
  assert.equal(liveLesen().auftrag, "Handyhalter 78 mm");
  liveKonfigSetzen({ tempo: "lernen" }, "louis");
  const l2 = await m.rufen("formwerk_live", { tempo: "sofort", zeiger: false });
  assert.equal(l2.structuredContent?.tempo, "lernen");
  assert.equal(l2.structuredContent?.zeiger, false);
  assert.deepEqual((l2.structuredContent?.ignoriert as { was: string }[]).map((x) => x.was), ["tempo"]);
  const l3 = await m.rufen("formwerk_live", { fertig: true });
  assert.match(textVon(l3).split("\n")[0]!, /fertig „Handyhalter 78 mm“/);
  const bad = await m.rufen("formwerk_live", { auftrag: "a", fertig: true });
  assert.equal(bad.isError, true);
  liveStopp();
  const antworten = (ja: boolean) => {
    const uhr = setInterval(() => liveFreigabeFrage.peek() && (clearInterval(uhr), liveFreigabeAntwort(ja)), 5);
  };
  antworten(false);
  const nein = await m.rufen("formwerk_live", { freigeben: true });
  assert.equal(nein.isError, true, "Louis sagt Nein");
  assert.match(textVon(nein), /gestoppt|Nein/);
  assert.equal(liveGestoppt.value, true);
  assert.equal(m.fragen.length, 0, "der MCP fragt nicht mehr selbst – die App fragt");
  antworten(true);
  const ja = await m.rufen("formwerk_live", { freigeben: true });
  assert.ok(!ja.isError, textVon(ja));
  assert.equal(liveGestoppt.value, false);
  await m.schliessen();
  liveBeenden();
});

await test("formwerk_warten {bis: weiter}: wartet, solange Louis angehalten hat, und meldet sein „Weiter“; nach Frist pausiert: true; gestoppt → weiter, aber gestoppt", async () => {
  liveStarten(new Attrappe());
  const m = await mcpMit(() => instanz("andocken").v);
  const frei = await m.rufen("formwerk_warten", { bis: "weiter", maxS: 1 });
  assert.equal(frei.structuredContent?.pausiert, false);
  livePauseSetzen("auto");
  const t0 = Date.now();
  const noch = await m.rufen("formwerk_warten", { bis: "weiter", maxS: 0.3 });
  assert.equal(noch.structuredContent?.pausiert, true);
  assert.equal(noch.structuredContent?.grund, "auto");
  assert.ok(Date.now() - t0 >= 280);
  setTimeout(liveWeiter, 120);
  const t1 = Date.now();
  const weiter = await m.rufen("formwerk_warten", { bis: "weiter", maxS: 5 });
  assert.equal(weiter.structuredContent?.pausiert, false);
  assert.ok(Date.now() - t1 < 2000, "wachte auf das Live-Ereignis, nicht auf die Frist");
  liveStopp();
  const g = await m.rufen("formwerk_warten", { bis: "weiter", maxS: 1 });
  assert.equal(g.structuredContent?.gestoppt, true);
  assert.match(textVon(g), /gestoppt/);
  await m.schliessen();
  liveBeenden();
});

await test("Unsichtbar: jedes ändernde Ergebnis trägt „⧉ unsichtbar – Louis sieht das nicht“ (nicht in Louis' Fenster, nicht bei lesenden Werkzeugen)", async () => {
  await neueSzene();
  const un = instanz("unsichtbar");
  const fenster = instanz("andocken");
  const m = await mcpMit((modus) => (modus === "unsichtbar" ? un.v : fenster.v));
  const stat = await m.rufen("formwerk_app", { unsichtbar: true });
  assert.ok(!stat.isError, textVon(stat));
  assert.doesNotMatch(textVon(stat), /⧉/, "formwerk_app selbst nicht");
  const r = await m.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] });
  assert.ok(!r.isError, textVon(r));
  assert.ok(textVon(r).split("\n").includes(UNSICHTBAR_HINWEIS), textVon(r));
  assert.equal(UNSICHTBAR_HINWEIS, "⧉ unsichtbar – Louis sieht das nicht");
  const st = await m.rufen("formwerk_stapel", { schritte: [{ befehl: "koerper.quader", antworten: ["@40,0,0", "20 20", "10"] }] });
  assert.ok(textVon(st).includes(UNSICHTBAR_HINWEIS));
  const lesen = await m.rufen("formwerk_szene");
  assert.doesNotMatch(textVon(lesen), /⧉/, "lesend: kein Hinweis");
  const live = await m.rufen("formwerk_live");
  assert.match(textVon(live), /Live-Modus aus/, "ohne Fenster ist der Live-Modus aus");
  assert.doesNotMatch(textVon(live), /⧉/);
  const ans = await m.rufen("formwerk_app", { unsichtbar: false });
  assert.ok(!ans.isError);
  const im = await m.rufen("formwerk_ansicht", { projektion: "ortho" });
  assert.doesNotMatch(textVon(im), /⧉/, "in Louis' Fenster kein Hinweis");
  await m.schliessen();
});

await test("Übergabe über Louis' Leiste: speichern, andocken, Louis wählt „einfügen“ → neue Objekte; die unsichtbare Instanz bleibt (geparkt), mit danach: fenster endet sie", async () => {
  liveStarten(new Attrappe());
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "live-test-"));
  const { uebergabeAusfuehrerSetzen } = await import("../src/fern/live.ts");
  uebergabeAusfuehrerSetzen(async (wahl, u) => ({ neu: [`${wahl}-${u.name}`], stand: 42 }));
  const fenster = instanz("andocken");
  // der Aufruf wartet auf Louis; er wählt nach 60 ms (nicht der Test selbst, die Leiste täte es)
  const ausfuehrer = async () => {
    for (let i = 0; i < 100 && !liveUebergabe.value; i++) await schlaf(20);
    await liveUebergabeWaehlen("einfuegen");
  };
  // zweiter Versuch: jetzt sind wir im Fenster – die unsichtbare Instanz ist geparkt
  const un2 = instanz("unsichtbar", { name: "Halter", ungespeichert: true });
  const m2 = await mcpMit((modus) => (modus === "unsichtbar" ? un2.v : fenster.v), { umgebung: { XDG_STATE_HOME: ordner } });
  await m2.rufen("formwerk_app", { unsichtbar: true });
  const [r] = await Promise.all([m2.rufen("formwerk_projekt", { aktion: "uebergeben" }), ausfuehrer()]);
  assert.ok(!r.isError, textVon(r));
  assert.equal(r.structuredContent?.wahl, "einfuegen");
  assert.deepEqual(r.structuredContent?.neu, ["einfuegen-Halter"]);
  const pfad = String(r.structuredContent?.pfad);
  assert.ok(pfad.startsWith(path.join(ordner, "formwerk", "uebergabe")) && pfad.endsWith(".3mf") && fs.existsSync(pfad), pfad);
  assert.match(textVon(r).split("\n")[0]!, /„Halter“ in Louis' Szene eingefügt/);
  assert.equal(un2.beendet(), false, "die unsichtbare Instanz läuft weiter");
  assert.doesNotMatch(textVon(r), /⧉/);
  // weiter im Fenster; zurück in die unsichtbare Instanz (geparkt) ohne Neustart
  const wieder = await m2.rufen("formwerk_app", { unsichtbar: true });
  assert.ok(!wieder.isError, textVon(wieder));
  assert.equal(un2.beendet(), false);
  assert.match(textVon(await m2.rufen("formwerk_befehl", { id: "koerper.quader", antworten: ["@90,0,0", "20 20", "10"] })), /⧉ unsichtbar/);
  await m2.schliessen();
  assert.equal(un2.beendet(), true, "Sitzungsende beendet auch die geparkte Instanz");
  // danach: "fenster" beendet sie sofort
  const un3 = instanz("unsichtbar", { name: "Dose" });
  const m3 = await mcpMit((modus) => (modus === "unsichtbar" ? un3.v : fenster.v), { umgebung: { XDG_STATE_HOME: ordner } });
  await m3.rufen("formwerk_app", { unsichtbar: true });
  const [r3] = await Promise.all([m3.rufen("formwerk_projekt", { aktion: "uebergeben", danach: "fenster" }), ausfuehrer()]);
  assert.ok(!r3.isError, textVon(r3));
  assert.equal(un3.beendet(), true);
  assert.equal(r3.structuredContent?.danach, "fenster");
  await m3.schliessen();
  // aus Louis' Fenster gibt es nichts zu übergeben
  const m4 = await mcpMit(() => fenster.v);
  const e4 = await m4.rufen("formwerk_projekt", { aktion: "uebergeben" });
  assert.equal(e4.isError, true);
  assert.match(textVon(e4), /Nichts zu übergeben/);
  await m4.schliessen();
  liveBeenden();
});

await test("Übergabe ohne Wahl: nach der Frist `wartet` (pfad), die Leiste fragt weiter; mit Elicitation fragt der Chat statt der Leiste (einfügen/öffnen/später) – die App führt die Wahl aus wie aus der Leiste", async () => {
  liveStarten(new Attrappe());
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "live-test-"));
  const fenster = instanz("andocken");
  // ohne Wahl: wartet. Die Frist kürzen wir über ein kurzes ZEITEN.uebergabeMs
  const alt = ZEITEN.uebergabeMs;
  ZEITEN.uebergabeMs = 150;
  const un = instanz("unsichtbar", { name: "Halter" });
  const m = await mcpMit((modus) => (modus === "unsichtbar" ? un.v : fenster.v), { umgebung: { XDG_STATE_HOME: ordner } });
  await m.rufen("formwerk_app", { unsichtbar: true });
  const w = await m.rufen("formwerk_projekt", { aktion: "uebergeben" });
  assert.ok(!w.isError, textVon(w));
  assert.equal(w.structuredContent?.wartet, true);
  assert.equal(w.structuredContent?.wahl, "wartet");
  assert.ok(fs.existsSync(String(w.structuredContent?.pfad)));
  assert.ok(liveUebergabe.value, "die Leiste fragt weiter");
  await m.schliessen();
  ZEITEN.uebergabeMs = alt;
  liveBeenden();
  // Chat: Louis' Wahl führt die App aus (live.uebergabe {wahl}) – sein Schritt „Von Claude übernommen: …“ bzw. öffnen mit
  // seiner Nachfrage bei Ungespeichertem –, nicht projekt.einfuegen/oeffnen im Namen von Claude (Nacharbeit L2)
  liveStarten(new Attrappe());
  const { uebergabeAusfuehrerSetzen: ausfuehrerSetzen } = await import("../src/fern/live.ts");
  const ausgefuehrt: string[] = [];
  let nachfrageAbbrechen = false;
  ausfuehrerSetzen(async (wahl, u) => {
    ausgefuehrt.push(`${wahl}:${u.name}`);
    if (wahl === "oeffnen" && nachfrageAbbrechen) throw new Error(`„${u.name}“ nicht geöffnet – die Übergabe wartet weiter`);
    return { ...(wahl === "einfuegen" && { neu: ["x"] }), stand: 1 };
  });
  for (const [wahl, abbrechen] of [["einfuegen", false], ["oeffnen", false], ["oeffnen", true], ["spaeter", false]] as const) {
    nachfrageAbbrechen = abbrechen;
    const f = instanz("andocken");
    const u = instanz("unsichtbar", { name: "Halter" });
    const mc = await mcpMit((modus) => (modus === "unsichtbar" ? u.v : f.v), { umgebung: { XDG_STATE_HOME: ordner }, elicit: () => ({ wahl }) });
    await mc.rufen("formwerk_app", { unsichtbar: true });
    const r = await mc.rufen("formwerk_projekt", { aktion: "uebergeben" });
    assert.ok(!r.isError, textVon(r));
    assert.equal(r.structuredContent?.wahl, abbrechen ? "wartet" : wahl);
    assert.equal(mc.fragen.length, 1);
    assert.match(mc.fragen[0]!, /Von Claude: „Halter“/);
    assert.ok(!f.gerufen.some((g) => g.methode === "projekt.einfuegen" || g.methode === "projekt.oeffnen"), "nicht im Namen von Claude");
    const lu = f.gerufen.filter((g) => g.methode === "live.uebergabe");
    assert.deepEqual(lu.map((g) => g.params.wahl), wahl === "spaeter" ? [] : [wahl], "im Chat gewählt: die App führt aus, ohne Frage");
    // Nachfrage abgebrochen: nichts geöffnet, die Frage steht in der Leiste
    assert.equal(!!liveUebergabe.value, abbrechen);
    liveUebergabe.value = null;
    await mc.schliessen();
  }
  assert.deepEqual(ausgefuehrt, ["einfuegen:Halter", "oeffnen:Halter", "oeffnen:Halter"]);
  liveBeenden();
});

await test("Sitzungsende: Ungespeichertes der unsichtbaren Instanz → ~/.local/state/formwerk/unsichtbar-sicherung/<zeit>-<projekt>.3mf, die letzten 10 bleiben; ohne Änderungen nichts", async () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), "live-test-"));
  const sich = path.join(ordner, "formwerk", "unsichtbar-sicherung");
  fs.mkdirSync(sich, { recursive: true });
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(sich, `2020-01-01-00-00-${String(i).padStart(2, "0")}-alt.3mf`), "x");
  const un = instanz("unsichtbar", { name: "Halter 2", ungespeichert: true });
  const m = await mcpMit(() => un.v, { umgebung: { XDG_STATE_HOME: ordner } });
  await m.rufen("formwerk_app", { unsichtbar: true });
  await m.schliessen();
  const dateien = fs.readdirSync(sich).filter((f) => f.endsWith(".3mf")).sort();
  assert.equal(dateien.length, 10, "die letzten 10");
  assert.ok(dateien.some((f) => /^\d{4}-\d\d-\d\d-\d\d-\d\d-\d\d-Halter_2\.3mf$/.test(f)), dateien.join(", "));
  assert.equal(un.beendet(), true);
  // sauber: nichts zu sichern
  const rein = instanz("unsichtbar", { name: "Sauber", ungespeichert: false });
  const m2 = await mcpMit(() => rein.v, { umgebung: { XDG_STATE_HOME: ordner } });
  await m2.rufen("formwerk_app", { unsichtbar: true });
  await m2.schliessen();
  assert.equal(fs.readdirSync(sich).filter((f) => f.includes("Sauber")).length, 0);
  assert.ok(!rein.gerufen.some((g) => g.methode === "projekt.speichern"));
});

// ── Review live (03.11.): Regressionstests der Funde ─────────────────────────────────────────────────────

await test("Review: ein Klick in der LETZTEN Etappe des Vorspiels hält den Aufruf an – erst „Weiter“ lässt ihn weiter", async () => {
  const b = new Attrappe();
  liveStarten(b);
  const a = liveVerteilerHaken.beginnen(kontext(), "befehl.ausfuehren", {}, []);
  const echt = b.ausfuehren.bind(b);
  // Louis klickt genau in der letzten Etappe (warten nach dem Schritt)
  b.ausfuehren = async (e: Etappe, sig: AbortSignal) => {
    await echt(e, sig);
    if (e.art === "warten") assert.equal(liveNutzerEingriff(), true, "Klick während des Vorspiels");
  };
  let fertig = false;
  const spiel = a.kx.live!.vorspiel(planFase(0, { befehl: "koerper.quader", hervor: undefined })).then(() => (fertig = true));
  await schlaf(150);
  assert.deepEqual(arten(b), ["gleiten", "klick", "warten"]);
  assert.equal(livePause.value?.grund, "auto");
  assert.equal(fertig, false, "der Befehl startet nicht unter Louis' Hand");
  liveWeiter();
  await spiel;
  assert.equal(fertig, true);
  a.ende({});
  liveBeenden();
});

await test("Review: Stopp gilt auch für projekt.speichern/export.datei (Oberflächen-Teil); formwerk_bild (_intern.bild) läuft weiter", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const { internAnmelden } = await import("../src/fern/verteiler.ts");
  let bilder = 0;
  internAnmelden("_intern.bild", true, async () => (bilder++, { png: new Uint8Array(), breite: 1, hoehe: 1, kamera: {} as never }));
  liveStopp();
  await assert.rejects(() => ausfuehren("_intern.projektDaten", { params: {} }, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "gestoppt");
  await assert.rejects(() => ausfuehren("_intern.exportDaten", { params: { pfad: "/tmp/x.stl" } }, kontext()), (e: { kuerzel?: string }) => e.kuerzel === "gestoppt");
  await ausfuehren("_intern.bild", { params: {} }, kontext());
  assert.equal(bilder, 1, "lesende Aufrufe laufen immer – auch das Prüfbild");
  liveFreigeben();
  const d = (await ausfuehren("_intern.projektDaten", { params: {} }, kontext())) as { daten?: Uint8Array };
  assert.ok(d.daten && d.daten.length > 0, "nach der Freigabe speichert es wieder");
  liveBeenden();
});

await test("Review: die Pause wartet nie länger als die Frist des Transports – `pausiert` statt `zeitlimit`", async () => {
  const { pauseFrist } = await import("../src/fern/live.ts");
  assert.equal(pauseFrist(0, 0), ZEITEN.pauseMaxMs, "ohne Frist: 30 s");
  assert.equal(pauseFrist(10_000, 0), 8500, "10-s-Methode: vor ihrer Frist");
  assert.equal(pauseFrist(120_000, 0), ZEITEN.pauseMaxMs);
  assert.equal(pauseFrist(10_000, 9000), 0);
  liveStarten(new Attrappe());
  await neueSzene();
  livePauseSetzen("louis");
  const t0 = Date.now();
  await assert.rejects(() => ausfuehren("auswahl.setzen", { objekte: [] }, { ...kontext(), zeitlimitMs: 2000 }), (e: { kuerzel?: string }) => e.kuerzel === "pausiert");
  const dauer = Date.now() - t0;
  assert.ok(dauer >= 400 && dauer < 1900, `${dauer} ms`);
  liveWeiter();
  liveBeenden();
});

await test("Review: Übergabe – ein Doppelklick auf „einfügen“ fügt nur einmal ein; scheitert die Wahl, bleibt die Frage stehen", async () => {
  liveStarten(new Attrappe());
  const { uebergabeAusfuehrerSetzen } = await import("../src/fern/live.ts");
  let laeufe = 0;
  let scheitern = false;
  uebergabeAusfuehrerSetzen(async () => {
    laeufe++;
    await schlaf(50);
    if (scheitern) throw new Error("„Halter“ nicht geöffnet – die Übergabe wartet weiter");
    return { neu: ["a"], stand: 3 };
  });
  const lauf = ausfuehren("live.uebergabe", { pfad: "/tmp/halter.3mf", name: "Halter" }, kontext()) as Promise<{ wahl: string }>;
  await schlaf(20);
  const [e1, e2] = await Promise.all([liveUebergabeWaehlen("einfuegen"), liveUebergabeWaehlen("einfuegen")]);
  assert.equal(laeufe, 1, "nur einmal ausgeführt");
  assert.equal(e1?.wahl, "einfuegen");
  assert.equal(e2, null);
  assert.equal((await lauf).wahl, "einfuegen");
  // Öffnen abgebrochen (Nachfrage) → Fehler, die Frage bleibt, der wartende Aufruf bekommt keine falsche Wahl
  scheitern = true;
  const l2 = ausfuehren("live.uebergabe", { pfad: "/tmp/halter.3mf", name: "Halter", fristS: 1 }, kontext()) as Promise<{ wahl: string }>;
  await schlaf(20);
  await assert.rejects(() => liveUebergabeWaehlen("oeffnen"), /nicht geöffnet/);
  assert.ok(liveUebergabe.value, "die Frage bleibt stehen");
  assert.equal((await l2).wahl, "wartet");
  liveBeenden();
});

await test("Review: „bis hier zurück“ zweimal auf denselben Schritt – beim zweiten Mal „schon der jetzige Stand“, keine falsche Rückfrage", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await quader("A");
  await quader("B");
  const s = liveSchritte.value;
  assert.deepEqual(liveZurueck(s[0]!), { ok: true, name: "A anlegen" });
  const n0 = verlaufEintraege().eintraege.length;
  const zweit = liveZurueck(s[0]!);
  assert.equal(zweit.ok, false);
  assert.equal((zweit as { louis?: string[] }).louis, undefined, "sein eigenes „Zurück zu“ ist keine Arbeit dahinter");
  assert.match((zweit as { grund: string }).grund, /schon der jetzige Stand/);
  assert.equal(verlaufEintraege().eintraege.length, n0, "kein weiterer Schritt");
  liveBeenden();
});

await test("Review: „Fertig: n Schritte“ zählt auch über die 100 Einträge der Leiste hinaus", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const o = await quader("Z");
  liveAuftragSetzen({ titel: "Viele" });
  for (let i = 0; i < 105; i++) fernSchritt(`Umbenennen ${i}`, () => ({ szene: mitObjekt(zustand.peek().szene, { ...o, name: `Z${i}` } as SzObjekt), auswahl: zustand.peek().auswahl }));
  assert.equal(liveSchritte.value.length, 100, "die Leiste hält 100");
  assert.equal(liveAuftragSchritte(), 105);
  liveBeenden();
});

await test("Review: Louis' gespeicherte Wahl gilt nach dem Neustart als seine; gespeichert wird nur, was er selbst gewählt hat", async () => {
  const { liveKonfig, liveLouisAusEinstellung, LIVE_STANDARD, tempoWirksam } = await import("../src/fern/live.ts");
  const gespeichert: unknown[] = [];
  const b = new Attrappe();
  b.sparsam = true; // prefers-reduced-motion
  liveStarten(b, { speichern: (k) => void gespeichert.push(k) });
  liveLouisAusEinstellung({ ...LIVE_STANDARD, tempo: "lernen" });
  liveKonfig.value = { ...LIVE_STANDARD, tempo: "lernen" }; // wie beim Start aus den Einstellungen geladen
  assert.equal(tempoWirksam(), "lernen", "reduzierte Bewegung erzwingt nicht Sofort gegen seine Wahl");
  const r = liveKonfigSetzen({ tempo: "sofort" }, "fern");
  assert.deepEqual(r.ignoriert.map((x) => x.was), ["tempo"]);
  // Claude schaltet den Zeiger aus (flüchtig), Louis wählt dann den Zeiger an: gespeichert wird nur sein Schlüssel
  liveKonfigSetzen({ kameraFolgen: true }, "fern");
  liveKonfigSetzen({ zeiger: false }, "louis");
  assert.deepEqual(gespeichert.at(-1), { tempo: "lernen", zeiger: false }, "kameraFolgen von Claude bleibt ungespeichert");
  liveBeenden();
});

// ── Nacharbeit 0.9.1 (Gegenprüfung Merge Live + Rezepte): Regressionstests der Funde ──────────────────────────
{
  (await import("../src/erzeuger/ablauf.ts")).erzeugerMethodenAnmelden();
  (await import("../src/erzeuger/gehaeuse/befehl.ts")).gehaeuseAnmelden();
  (await import("../src/erzeuger/rezept/befehl.ts")).rezeptErzeugerAnmelden();
  (await import("../src/fern/methoden-rezept.ts")).methodenRezeptAnmelden();
  (await import("../src/fern/methoden-rezept-aufnahme.ts")).aufnahmeAnmelden();
}
const { effect } = await import("@preact/signals");
const { aufnahmeLaeuft, aufnahmeVergessen } = await import("../src/fern/methoden-rezept-aufnahme.ts");
const { liveAuftrag, liveLaeuft, uebergabeAusfuehrerSetzen } = await import("../src/fern/live.ts");
const { aktiv } = await import("../src/befehle/rahmen.ts");
const { fernGesperrt, internAnmelden } = await import("../src/fern/verteiler.ts");
const anzahlObjekte = () => zustand.peek().szene.objekte.size;
const quaderParam = (x: number, als: string) => ({ befehl: "koerper.quader", parameter: { mitte: [x, 0, 0], groesse: [10, 10, 10] }, als });
const quaderAntwort = (ecke: string) => ({ befehl: "koerper.quader", antworten: [ecke, "20 20", "10"] });
// Louis' eigener Schritt (Herkunft nutzer)
async function louisQuader(name: string, ecke: Vec3): Promise<SzObjekt> {
  const z = zustand.peek();
  const handle = (await k().anfrage("primitiv", { def: { art: "quader", ecke, groesse: [20, 20, 10] } })).koerper;
  const o = { id: `n${Math.random().toString(36).slice(2, 9)}`, name, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as unknown as SzObjekt;
  mitHerkunft({ quelle: "nutzer" }, () => uebernehmen(`${name} anlegen`, { szene: mitObjekt(z.szene, o), auswahl: z.auswahl }));
  return o;
}
// Stoppt Live, sobald sich der Stand zum n-ten Mal ändert (nach Schritt n eines Stapels)
function stoppNach(nSchritte: number): () => void {
  let z = 0;
  let erst = true;
  return effect(() => {
    void stand.value;
    if (erst) return void (erst = false);
    if (++z === nSchritte) liveStopp();
  });
}
const fehlerVon = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return fehlerBild(e);
  }
  assert.fail("Fehler erwartet");
};
// Eine ändernde Methode, die die Sperre hält, bis der Test sie loslässt
let loslassen: (() => void) | null = null;
internAnmelden("_intern.probeLang" as never, true, () => new Promise((r) => (loslassen = () => r({} as never))));

await test("Nacharbeit live-N1: nach dem Stopp kommt verlauf.zuruecksetzen {auchNutzer} nicht durchs Gate – Louis' Teil bleibt; ohne auchNutzer räumt Claude eigene Schritte weiter auf", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const m = (await ausfuehren("verlauf.marke", {}, kontext())) as { marke: string };
  await quader("Claudes Teil");
  const louis = await louisQuader("Louis' Teil", [80, 0, 0]);
  liveStopp();
  const f = await fehlerVon(ausfuehren("verlauf.zuruecksetzen", { marke: m.marke, auchNutzer: true }, kontext()));
  assert.equal(f.kuerzel, "gestoppt");
  assert.ok(zustand.peek().szene.objekte.has(louis.id), "Louis' Teil bleibt");
  assert.equal(anzahlObjekte(), 2);
  // ohne auchNutzer: am Gate vorbei, aber zuruecksetzenErlaubt hält Louis' Schritt
  assert.equal((await fehlerVon(ausfuehren("verlauf.zuruecksetzen", { marke: m.marke }, kontext()))).kuerzel, "verboten");
  liveFreigeben();
  const m2 = (await ausfuehren("verlauf.marke", {}, kontext())) as { marke: string };
  await quader("Noch ein Teil von Claude");
  liveStopp();
  await ausfuehren("verlauf.zuruecksetzen", { marke: m2.marke }, kontext());
  assert.equal(anzahlObjekte(), 2, "nur Claudes Schritt ist weg");
  liveBeenden();
});

await test("Nacharbeit M2: Stopp mitten im Stapel/Rezept setzt zurück – keine halbe Arbeit, Fehler `gestoppt` mit zurueckgesetzt; Esc (Louis übernimmt) setzt weiter nicht zurück", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const vorStand = stand.peek();
  let aus = stoppNach(1);
  let f = await fehlerVon(ausfuehren("stapel.ausfuehren", { schritte: [quaderParam(0, "$a"), quaderParam(20, "$b"), quaderParam(40, "$c")] }, kontext()));
  aus();
  assert.equal(f.kuerzel, "gestoppt", `${f.text} ${JSON.stringify(f.daten)}`);
  assert.equal(f.daten?.zurueckgesetzt, true);
  assert.equal(f.daten?.ausgang, "abgebrochen");
  assert.equal(anzahlObjekte(), 0, "nichts halb übernommen");
  assert.notEqual(stand.peek(), vorStand - 1);
  liveFreigeben();
  // rezept.anlegen: kein Zwischenobjekt bleibt stehen
  const rez = { name: "Klotz", parameter: { b: { wert: 10 } }, schritte: [quaderParam(0, "$a"), { ...quaderParam(5, "$b"), parameter: { mitte: [5, 0, 0], groesse: ["${b}", 10, 10] } }, { befehl: "koerper.vereinen", auswahl: { objekte: ["$a", "$b"] }, als: "$k" }], ergebnis: ["$k"] };
  aus = stoppNach(1);
  f = await fehlerVon(ausfuehren("rezept.anlegen", rez, kontext()));
  aus();
  assert.equal(f.kuerzel, "gestoppt", f.text);
  assert.equal(anzahlObjekte(), 0);
  liveFreigeben();
  // rezept.setzen auf einem Rezept-Teil: das Teil bleibt, wie es war, kein verwaistes „a“
  await ausfuehren("rezept.anlegen", { ...rez, ausgabe: "kurz" }, kontext());
  const teil = [...zustand.peek().szene.objekte.values()][0]!;
  const vorher = zustand.peek().szene.objekte;
  aus = stoppNach(1);
  f = await fehlerVon(ausfuehren("rezept.setzen", { id: teil.id, parameter: { b: 30 } }, kontext()));
  aus();
  assert.equal(f.kuerzel, "gestoppt", f.text);
  assert.equal(f.daten?.zurueckgesetzt, true);
  assert.equal(zustand.peek().szene.objekte, vorher, "Szene genau wie vorher");
  liveFreigeben();
  // Esc = Louis übernimmt: der Stapel bleibt (wie bisher)
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  // Louis drückt Esc im Vorspiel des zweiten Schritts
  const escAus = effect(() => {
    if (stand.value && anzahlObjekte() === 1) b.halten = async () => void liveEsc();
  });
  const fe = await fehlerVon(ausfuehren("stapel.ausfuehren", { schritte: [quaderAntwort("@0,0,0"), quaderAntwort("@40,0,0")] }, kontext()));
  escAus();
  assert.equal(fe.daten?.zurueckgesetzt, false);
  assert.match(String(fe.daten?.grund), /Louis hat übernommen/);
  assert.equal(anzahlObjekte(), 1, "Esc: Louis hat übernommen, der erste Schritt bleibt");
  liveBeenden();
});

await test("Nacharbeit M1: nach dem Stopp lässt sich die Aufnahme verwerfen; rezept.beenden mit ergebnis bleibt gestoppt", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await ausfuehren("rezept.aufnehmen", { name: "M1", parameter: { b: { wert: 20 } } }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$a" }, kontext());
  liveStopp();
  assert.equal((await fehlerVon(ausfuehren("rezept.beenden", { ergebnis: ["$a"] }, kontext()))).kuerzel, "gestoppt");
  assert.equal(aufnahmeLaeuft(), true);
  await ausfuehren("rezept.beenden", { verwerfen: true }, kontext());
  assert.equal(aufnahmeLaeuft(), false, "verworfen – die Leiste zeigt keine Aufnahme mehr");
  assert.equal(anzahlObjekte(), 1, "die Szene bleibt");
  aufnahmeVergessen();
  liveBeenden();
});

await test("Nacharbeit merge-N1: ein Rezept steht in der Leiste als EIN Stapel mit Teilschritten; die Leiste zeigt „Stapel i/n“", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const vor = liveSchritte.peek().length;
  const gesehen: { index: number; von: number }[] = [];
  const aus = effect(() => void (liveLaeuft.value?.stapel && gesehen.push(liveLaeuft.value.stapel)));
  await ausfuehren("rezept.anlegen", { name: "N1", parameter: { b: { wert: 10 } }, schritte: [quaderParam(0, "$a"), quaderParam(20, "$b"), { befehl: "koerper.vereinen", auswahl: { objekte: ["$a", "$b"] }, als: "$k" }], ergebnis: ["$k"] }, kontext());
  aus();
  const neu = liveSchritte.peek().slice(vor);
  assert.equal(neu.length, 1, neu.map((s) => s.name).join(" | "));
  assert.equal(neu[0]!.stapel, true);
  assert.equal(neu[0]!.name, "Rezept ‚N1‘");
  assert.equal(neu[0]!.status, "ok");
  assert.ok((neu[0]!.teile?.length ?? 0) >= 3);
  assert.ok(gesehen.some((s) => s.von === 3 && s.index === 3), JSON.stringify(gesehen));
  liveBeenden();
});

await test("Nacharbeit M4: während einer Aufnahme zeigt die Leiste die Notiz ausgewertet („Breite 20“ statt „Breite ${b}“)", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await ausfuehren("rezept.aufnehmen", { name: "M4", parameter: { b: { wert: 20 } } }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, notiz: "Breite ${b}" }, kontext());
  assert.equal(liveSchritte.peek().at(-1)?.notiz, "Breite 20");
  aufnahmeVergessen();
  liveBeenden();
});

await test("Review Nacharbeit (GPT P2): die Probe in rezept.beenden steht nicht in der Leiste; ein Stopp während der Probe meldet `gestoppt`, nicht „nicht abspielbar“", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await ausfuehren("rezept.aufnehmen", { name: "P3", parameter: { b: { wert: 20 } } }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$a" }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [30, 0, 0], groesse: ["${b}", 10, 10] }, als: "$b" }, kontext());
  const vor = liveSchritte.peek().length;
  await ausfuehren("rezept.beenden", { ergebnis: ["$a", "$b"] }, kontext());
  const neu = liveSchritte.peek().slice(vor);
  const namen = liveSchritte.peek().flatMap((s) => [s.name, ...(s.teile ?? []).map((t) => t.name)]);
  assert.ok(neu.length <= 1, `nur das Beenden: ${neu.map((s) => s.name).join(" | ")}`);
  assert.ok(!namen.some((n) => /Probe/.test(n)), namen.join(" | "));
  // Stopp mitten in der Probe
  await neueSzene();
  await ausfuehren("rezept.aufnehmen", { name: "P4", parameter: { b: { wert: 20 } } }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [0, 0, 0], groesse: ["${b}", 10, 10] }, als: "$a" }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", parameter: { mitte: [30, 0, 0], groesse: ["${b}", 10, 10] }, als: "$b" }, kontext());
  const aus = stoppNach(1);
  const f = await fehlerVon(ausfuehren("rezept.beenden", { ergebnis: ["$a", "$b"] }, kontext()));
  aus();
  assert.equal(f.kuerzel, "gestoppt", `${f.text} ${JSON.stringify(f.daten)}`);
  assert.equal(aufnahmeLaeuft(), true, "nichts gespeichert, die Aufnahme bleibt");
  assert.equal(anzahlObjekte(), 2, "die Probe ist zurückgesetzt");
  liveFreigeben();
  aufnahmeVergessen();
  liveBeenden();
});

await test("Nacharbeit LA2: Pause, während ein Aufruf in der Schlange steht – er wartet bis „Weiter“, ohne die Sperre zu halten", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const a = ausfuehren("_intern.probeLang", {}, kontext());
  await schlaf(10);
  let bFertig = false;
  const b = ausfuehren("auswahl.setzen", { objekte: [] }, kontext()).then(() => void (bFertig = true));
  await schlaf(10);
  livePauseSetzen("louis");
  loslassen!();
  await a;
  await schlaf(80);
  assert.equal(bFertig, false, "wartet an der Pause");
  assert.equal(fernBelegt.value, null, "wartend ist nichts belegt");
  liveWeiter();
  await b;
  assert.equal(bFertig, true);
  liveBeenden();
});

await test("Nacharbeit LA5: die Pausenfrist rechnet ab Eingang – nach 1,7 s in der Schlange endet die Auto-Pause vor der Frist des Transports (2 s) mit `pausiert`", async () => {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  const a = ausfuehren("_intern.probeLang", {}, kontext());
  await schlaf(10);
  const t0 = Date.now();
  b.halten = async () => void livePauseSetzen("auto"); // Louis klickt in der ersten Etappe
  const f = fehlerVon(ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "5"] }, { ...kontext(), zeitlimitMs: 2000 }));
  await schlaf(1700);
  loslassen!();
  await a;
  const e = await f;
  const dauer = Date.now() - t0;
  assert.equal(e.kuerzel, "pausiert");
  assert.ok(dauer < 2000, `${dauer} ms ab Eingang`);
  liveWeiter();
  liveBeenden();
});

await test("Nacharbeit LA8: zurückgerollter Stapel – keine Teilschritte ✓, „schritte“ unverändert; ohne Rollback (beiFehler stoppen) bleiben sie ✓", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const vor = liveLesen().schritte;
  const kaputt = { befehl: "bearbeiten.fase", auswahl: { teile: [{ objekt: "gibtsnicht", art: "kante", filter: { typ: "linie" } }] }, antworten: ["1"] };
  const f = await fehlerVon(ausfuehren("stapel.ausfuehren", { name: "Kaputt", schritte: [quaderAntwort("@0,0,0"), quaderAntwort("@40,0,0"), kaputt] }, kontext()));
  assert.equal(f.daten?.zurueckgesetzt, true);
  const eltern = liveSchritte.peek().at(-1)!;
  assert.equal(eltern.status, "fehler");
  assert.equal(eltern.teile?.length, 2);
  assert.ok(eltern.teile!.every((t) => t.status === "fehler" && t.zustand === null), JSON.stringify(eltern.teile!.map((t) => t.status)));
  assert.equal(liveLesen().schritte, vor);
  await ausfuehren("stapel.ausfuehren", { name: "Halb", beiFehler: "stoppen", schritte: [quaderAntwort("@0,0,0"), kaputt] }, kontext()).catch(() => {});
  const halb = liveSchritte.peek().at(-1)!;
  assert.equal(halb.teile?.[0]?.status, "ok", "bleibt im Verlauf: ✓");
  assert.ok(halb.teile?.[0]?.zustand?.deref(), "„zurück“ geht weiter");
  assert.equal(liveLesen().schritte, vor + 1);
  liveBeenden();
});

await test("Nacharbeit LA6: ein Stapelschritt ohne Vorspiel (Erzeuger) erbt nicht die Erklärung des vorigen", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await ausfuehren("stapel.ausfuehren", { name: "Gehäuse", schritte: [quaderAntwort("@0,0,0"), { erzeuger: { art: "gehaeuse", parameter: { breite: 60, tiefe: 40, hoehe: 25 } } }] }, kontext());
  const t = liveSchritte.peek().at(-1)!.teile!;
  assert.equal(t.length, 2);
  assert.ok(!/Quader/.test(t[1]!.erklaerung), t[1]!.erklaerung);
  liveBeenden();
});

await test("Nacharbeit LA4: Stopp beendet auch einen offenen Fernbefehl (offenLassen) – die Verlaufsleiste ist nicht mehr gesperrt, nichts übernommen", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const r = (await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", offenLassen: true }, kontext())) as { status?: string };
  assert.equal(r.status, "wartet");
  assert.equal(aktiv.peek()?.quelle, "fern");
  liveStopp();
  await schlaf(30);
  assert.equal(aktiv.peek(), null);
  assert.equal(fernGesperrt(), false);
  assert.equal(anzahlObjekte(), 0);
  liveBeenden();
});

// Louis ersetzt bzw. löscht während der Pause den Körper, den Claude gerade fasen will
async function pauseMitLouis(ersatz: "zylinder" | "loeschen") {
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  const q = (await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"], name: "Platte" }, kontext())) as { neu: string[] };
  const id = q.neu[0]!;
  const alt = zustand.peek().szene.objekte.get(id)!;
  b.halten = async () => void livePauseSetzen("auto");
  const p = ausfuehren("befehl.ausfuehren", { id: "bearbeiten.fase", auswahl: { teile: [{ objekt: id, art: "kante", filter: { naechsteZu: [10, 0, 10] } }] }, antworten: ["1"] }, kontext());
  const ergebnis = p.then((r) => ({ ok: true as const, r: r as { warnungen?: string[] } }), (e: unknown) => ({ ok: false as const, f: fehlerBild(e) }));
  for (let i = 0; i < 50 && !livePause.peek(); i++) await schlaf(10);
  const z = zustand.peek();
  if (ersatz === "loeschen") {
    const objekte = new Map(z.szene.objekte);
    objekte.delete(id);
    mitHerkunft({ quelle: "nutzer" }, () => uebernehmen("Platte löschen", { szene: { ...z.szene, objekte }, auswahl: { objekte: [], teile: [] } }));
  } else {
    // Platzierung (10, 10, 0) bleibt: der obere Kreis geht durch (10, 0, 10) – dieselbe Abfrage trifft jetzt ihn
    const handle = (await k().anfrage("primitiv", { def: { art: "zylinder", basis: [0, -2, 0], achse: [0, 0, 1], radius: 8, hoehe: 10 } })).koerper;
    mitHerkunft({ quelle: "nutzer" }, () => uebernehmen("Platte ersetzen", { szene: mitObjekt(z.szene, { ...alt, handle } as SzObjekt), auswahl: z.auswahl }));
  }
  liveWeiter();
  const r = await ergebnis;
  liveBeenden();
  return r;
}

await test("Nacharbeit L4: Louis ersetzt den Körper an der Pause – Claudes Aufruf bezieht die Kanten neu (kein Fehlgriff mit alten Tags) und nennt seine Arbeit", async () => {
  const r = await pauseMitLouis("zylinder");
  assert.ok(r.ok, r.ok ? "" : `${r.f.kuerzel}: ${r.f.text}`);
  assert.ok(r.r.warnungen?.some((w) => /Louis hat zwischendurch gearbeitet/.test(w)), JSON.stringify(r.r.warnungen));
});

await test("Nacharbeit LA11: scheitert der gehaltene Aufruf nach Louis' Änderung, trägt der Fehler „Louis hat zwischendurch gearbeitet“ in daten.warnungen", async () => {
  const r = await pauseMitLouis("loeschen");
  assert.equal(r.ok, false);
  const w = r.ok ? [] : ((r.f.daten?.warnungen as string[] | undefined) ?? []);
  assert.ok(w.some((x) => /Louis hat zwischendurch gearbeitet/.test(x)), JSON.stringify(r.ok ? r : r.f));
});

await test("Nacharbeit L6a: Esc bricht einen an der Pause gehaltenen Aufruf sofort ab (vor der Schlange wie am Haltepunkt)", async () => {
  const alt = ZEITEN.pauseMaxMs;
  ZEITEN.pauseMaxMs = 5000;
  const b = new Attrappe();
  liveStarten(b);
  await neueSzene();
  livePauseSetzen("louis");
  const t0 = Date.now();
  const f = fehlerVon(ausfuehren("auswahl.setzen", { objekte: [] }, kontext()));
  await schlaf(50);
  assert.equal(liveEsc(), true);
  const e = await f;
  assert.equal(e.kuerzel, "abgebrochen");
  assert.equal(e.daten?.durch, "nutzer");
  assert.ok(Date.now() - t0 < 1000);
  // am ersten Haltepunkt des Vorspiels
  liveWeiter();
  b.halten = async () => void livePauseSetzen("auto");
  const f2 = fehlerVon(ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "5"] }, kontext()));
  for (let i = 0; i < 50 && !livePause.peek(); i++) await schlaf(10);
  await schlaf(30);
  assert.equal(liveEsc(), true);
  assert.equal((await f2).kuerzel, "abgebrochen");
  assert.equal(anzahlObjekte(), 0);
  liveWeiter();
  ZEITEN.pauseMaxMs = alt;
  liveBeenden();
});

await test("Nacharbeit L6c: eine zweite Übergabe ersetzt die erste – die erste antwortet sofort „wartet“ mit ersetzt; Louis' Wahl gilt der gezeigten", async () => {
  liveStarten(new Attrappe());
  const gewaehlt: string[] = [];
  uebergabeAusfuehrerSetzen(async (wahl, u) => (gewaehlt.push(`${wahl}:${u.name}`), { neu: [], stand: 1 }));
  const t0 = Date.now();
  const eins = ausfuehren("live.uebergabe", { pfad: "/tmp/a.3mf", name: "Erstes", fristS: 5 }, kontext()) as Promise<{ wahl: string; ersetzt?: boolean }>;
  await schlaf(30);
  const zwei = ausfuehren("live.uebergabe", { pfad: "/tmp/b.3mf", name: "Zweites", fristS: 5 }, kontext()) as Promise<{ wahl: string }>;
  const e1 = await eins;
  assert.equal(e1.wahl, "wartet");
  assert.equal(e1.ersetzt, true);
  assert.ok(Date.now() - t0 < 1000, "sofort, nicht erst nach der Frist");
  assert.equal(liveUebergabe.value?.name, "Zweites");
  await liveUebergabeWaehlen("einfuegen");
  assert.equal((await zwei).wahl, "einfuegen");
  assert.deepEqual(gewaehlt, ["einfuegen:Zweites"]);
  liveBeenden();
});

await test("Nacharbeit LA7: projekt.neu nach dem Auftrag lässt den Auftrag stehen – „Fertig: n“ zählt ab dem Laden, „Alles zurück“ führt zum geladenen Stand", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] }, kontext());
  await ausfuehren("live.auftrag", { titel: "Halter" }, kontext());
  await ausfuehren("projekt.neu", { verwerfen: true }, kontext());
  assert.equal(liveLesen().auftrag, "Halter");
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@40,0,0", "20 20", "10"] }, kontext());
  await ausfuehren("live.auftrag", { fertig: true }, kontext());
  assert.equal(liveAuftragSchritte(), 1);
  assert.equal(liveAllesZurueck().ok, true);
  assert.equal(anzahlObjekte(), 0);
  liveBeenden();
});

await test("Nacharbeit LA13: arbeitet Claude nach „fertig“ weiter, ist der Auftrag wieder offen", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  await ausfuehren("live.auftrag", { titel: "Halter" }, kontext());
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@0,0,0", "20 20", "10"] }, kontext());
  await ausfuehren("live.auftrag", { fertig: true }, kontext());
  assert.equal(liveLesen().fertig, true);
  await ausfuehren("befehl.ausfuehren", { id: "koerper.quader", antworten: ["@40,0,0", "20 20", "10"] }, kontext());
  assert.equal(liveLesen().fertig, undefined);
  assert.equal(liveAuftrag.value?.fertig, false);
  liveBeenden();
});

await test("Nacharbeit L1: _intern.beendenFreigabe (app.beenden fragt vorher) hält Stopp und Pause ein", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  liveStopp();
  assert.equal((await fehlerVon(ausfuehren("_intern.beendenFreigabe", {}, kontext()))).kuerzel, "gestoppt");
  liveFreigeben();
  livePauseSetzen("louis");
  let fertig = false;
  const lauf = ausfuehren("_intern.beendenFreigabe", {}, kontext()).then(() => void (fertig = true));
  await schlaf(60);
  assert.equal(fertig, false, "wartet an der Pause");
  liveWeiter();
  await lauf;
  assert.deepEqual(await ausfuehren("_intern.beendenFreigabe", {}, kontext()), {});
  liveBeenden();
});

await test("Nacharbeit LA9: „In meine Szene einfügen“, während Louis selbst einen Befehl offen hat – sein Befehl endet vorher, das Eingefügte bleibt (ein ersetzender Schritt überschreibt es nicht)", async () => {
  const { befehlAnmelden } = await import("../src/befehle/register.ts");
  const R = await import("../src/befehle/rahmen.ts");
  liveStarten(new Attrappe());
  await neueSzene();
  const basis = await quader("Basis");
  // wie Greifen: jeder Zug rechnet vom Stand vor dem Befehl und ersetzt den eigenen letzten Schritt
  befehlAnmelden({ id: "test.ziehen", name: "Test ziehen", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", ausfuehren: async (kx: import("../src/befehle/rahmen.ts").Kontext) => {
    const z0 = kx.zustand();
    const gezogen = (dx: number) => ({ szene: mitObjekt(z0.szene, { ...basis, platzierung: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, dx, 0, 0, 1] } as SzObjekt), auswahl: z0.auswahl });
    kx.uebernehmen("Ziehen", gezogen(5));
    await kx.frage({ hinweis: "Ziehen", punkt: true, felder: [], fertigErlaubt: true });
    kx.uebernehmen("Ziehen", gezogen(10), { ersetzen: true });
  } } as never);
  let eingefuegt = "";
  uebergabeAusfuehrerSetzen(async (_wahl, u) => {
    const z = zustand.peek();
    const handle = (await k().anfrage("primitiv", { def: { art: "quader", ecke: [200, 0, 0], groesse: [10, 10, 10] } })).koerper;
    const o = { id: `u${Math.random().toString(36).slice(2, 9)}`, name: u.name, art: "koerper", handle, platzierung: EINS, sichtbar: true, gesperrt: false, druckbar: true, flaechenFarben: [] } as unknown as SzObjekt;
    eingefuegt = o.id;
    mitHerkunft({ quelle: "nutzer" }, () => uebernehmen(`Von Claude übernommen: ${u.name}`, { szene: mitObjekt(z.szene, o), auswahl: z.auswahl }));
    return { neu: [o.id], stand: stand.peek() };
  });
  const lauf = R.starten("test.ziehen", { quelle: "nutzer" });
  await R.naechsteAnforderung();
  assert.equal(aktiv.peek()?.quelle, "nutzer");
  const frage = ausfuehren("live.uebergabe", { pfad: "/tmp/halter.3mf", name: "Halter" }, kontext());
  await schlaf(20);
  await liveUebergabeWaehlen("einfuegen");
  await frage;
  if (aktiv.peek()) R.antworten({ art: "fertig" });
  await lauf;
  assert.ok(zustand.peek().szene.objekte.has(eingefuegt), "das Eingefügte bleibt");
  const v = verlaufEintraege();
  assert.equal(v.eintraege[v.aktuell]?.name, "Von Claude übernommen: Halter");
  liveBeenden();
});

await test("Review Nacharbeit (API 1): Stopp, während ein Stapelschritt noch rechnet (Befehl aktiv, nichts übernommen) – `gestoppt`, zurückgesetzt", async () => {
  const { befehlAnmelden } = await import("../src/befehle/register.ts");
  let losRechnen: () => void = () => {};
  let rechnet: () => void = () => {};
  const begonnen = new Promise<void>((r) => (rechnet = r));
  // wie eine lange Kernrechnung nach der letzten Antwort: der Befehl ist aktiv, hat aber noch nichts übernommen
  befehlAnmelden({ id: "test.rechnen", name: "Test rechnen", suchbegriffe: [], gruppe: "bearbeiten", typ: "werkzeug", kategorie: "bearbeiten", symbol: "·", beschreibung: "Test", ausfuehren: async () => {
    rechnet();
    await new Promise<void>((r) => (losRechnen = r));
  } } as never);
  liveStarten(new Attrappe());
  await neueSzene();
  const p = fehlerVon(ausfuehren("stapel.ausfuehren", { schritte: [quaderParam(0, "$a"), { befehl: "test.rechnen" }, quaderParam(40, "$c")] }, kontext()));
  await begonnen;
  assert.equal(aktiv.peek()?.quelle, "fern", "der Fernbefehl läuft noch");
  liveStopp();
  losRechnen();
  const f = await p;
  assert.equal(f.kuerzel, "gestoppt", `${f.text} ${JSON.stringify(f.daten)}`);
  assert.equal(f.daten?.zurueckgesetzt, true);
  assert.equal(anzahlObjekte(), 0, "nichts halb übernommen");
  liveBeenden();
});

await test("Review Nacharbeit (GPT P1): Esc an der Pause mitten in Claudes Rezept nimmt Louis' Schritt von zwischendurch nicht zurück", async () => {
  const { liveGehalten } = await import("../src/fern/live.ts");
  const alt = ZEITEN.pauseMaxMs;
  ZEITEN.pauseMaxMs = 5000;
  liveStarten(new Attrappe());
  await neueSzene();
  const louis = await louisQuader("Louis alt", [100, 0, 0]);
  const rez = { name: "Paar", parameter: {}, schritte: [quaderParam(0, "$a"), quaderParam(20, "$b")], ergebnis: ["$a", "$b"] };
  let n = 0;
  const aus = effect(() => {
    void stand.value;
    if (++n === 2) livePauseSetzen("louis"); // nach dem ersten Schritt des Rezepts
  });
  const f = fehlerVon(ausfuehren("rezept.anlegen", rez, kontext()));
  for (let i = 0; i < 300 && !(livePause.peek() && liveGehalten.peek() > 0); i++) await schlaf(10);
  aus();
  assert.ok(liveGehalten.peek() > 0, "das Rezept wartet an der Pause");
  const z = zustand.peek();
  mitHerkunft({ quelle: "nutzer" }, () => uebernehmen("Umbenennen", { szene: mitObjekt(z.szene, { ...z.szene.objekte.get(louis.id)!, name: "Louis neu" } as SzObjekt), auswahl: z.auswahl }));
  assert.equal(liveEsc(), true);
  const e = await f;
  assert.equal(e.kuerzel, "abgebrochen", e.text);
  assert.equal(zustand.peek().szene.objekte.get(louis.id)?.name, "Louis neu", "Louis' Umbenennen bleibt");
  assert.equal(e.daten?.zurueckgesetzt, false);
  assert.doesNotMatch(e.text, /nichts geändert/);
  liveWeiter();
  ZEITEN.pauseMaxMs = alt;
  liveBeenden();
});

await test("Nacharbeit (Review GPT): Stopp setzt auch einen Stapel mit beiFehler „stoppen“ zurück", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const aus = stoppNach(1);
  const f = await fehlerVon(ausfuehren("stapel.ausfuehren", { beiFehler: "stoppen", schritte: [quaderParam(0, "$a"), quaderParam(20, "$b"), quaderParam(40, "$c")] }, kontext()));
  aus();
  assert.equal(f.kuerzel, "gestoppt");
  assert.equal(f.daten?.zurueckgesetzt, true);
  assert.equal(anzahlObjekte(), 0);
  liveBeenden();
});

await test("Nacharbeit (Review GPT): wählt Louis im Chat eine Übergabe, die schon in der Leiste wartet, ist sie erledigt – kein zweites Einfügen", async () => {
  liveStarten(new Attrappe());
  const gewaehlt: string[] = [];
  uebergabeAusfuehrerSetzen(async (wahl, u) => (gewaehlt.push(`${wahl}:${u.name}`), { neu: ["x"], stand: 1 }));
  const leiste = ausfuehren("live.uebergabe", { pfad: "/tmp/h.3mf", name: "Halter", fristS: 5 }, kontext()) as Promise<{ wahl: string }>;
  await schlaf(20);
  const chat = (await ausfuehren("live.uebergabe", { pfad: "/tmp/h.3mf", name: "Halter", wahl: "einfuegen" }, kontext())) as { wahl: string };
  assert.equal(chat.wahl, "einfuegen");
  assert.equal(liveUebergabe.value, null, "die Frage ist weg");
  assert.equal((await leiste).wahl, "einfuegen", "der wartende Aufruf erfährt die Wahl");
  assert.equal(await liveUebergabeWaehlen("einfuegen"), null);
  assert.deepEqual(gewaehlt, ["einfuegen:Halter"]);
  liveBeenden();
});

await test("Review Nacharbeit (GPT P2, API 5): scheitert eine im Chat gewählte Übergabe B, ersetzt sie die wartende A – Louis' spätere Wahl von B geht nicht an A; der Grund steht im Ergebnis", async () => {
  liveStarten(new Attrappe());
  const gewaehlt: string[] = [];
  let oeffnenKlappt = false;
  uebergabeAusfuehrerSetzen(async (wahl, u) => {
    if (wahl === "oeffnen" && !oeffnenKlappt) throw new Error(`„${u.name}“ nicht geöffnet – die Übergabe wartet weiter`);
    gewaehlt.push(`${wahl}:${u.name}`);
    return { neu: ["x"], stand: 1 };
  });
  const a = ausfuehren("live.uebergabe", { pfad: "/tmp/a.3mf", name: "A", fristS: 5 }, kontext()) as Promise<{ wahl: string; name: string; ersetzt?: true }>;
  await schlaf(20);
  const b = (await ausfuehren("live.uebergabe", { pfad: "/tmp/b.3mf", name: "B", wahl: "oeffnen" }, kontext())) as { wahl: string; grund?: string };
  assert.equal(b.wahl, "wartet");
  assert.match(b.grund ?? "", /nicht geöffnet/);
  assert.equal(liveUebergabe.value?.name, "B", "die Leiste fragt nach B");
  const ra = await a;
  assert.equal(ra.wahl, "wartet");
  assert.equal(ra.ersetzt, true, "A ist ersetzt");
  oeffnenKlappt = true;
  const leiste = await liveUebergabeWaehlen("oeffnen");
  assert.equal(leiste?.name, "B");
  assert.deepEqual(gewaehlt, ["oeffnen:B"]);
  liveBeenden();
});

await test("Review Nacharbeit (eigener Fund): eine im Chat gewählte Übergabe fährt nicht in einen laufenden Fernaufruf – belegt, nichts eingefügt", async () => {
  liveStarten(new Attrappe());
  await neueSzene();
  const gewaehlt: string[] = [];
  uebergabeAusfuehrerSetzen(async (wahl, u) => (gewaehlt.push(`${wahl}:${u.name}`), { neu: ["x"], stand: 1 }));
  const lang = ausfuehren("_intern.probeLang", {}, kontext());
  await schlaf(10);
  assert.ok(fernBelegt.peek(), "ein Fernaufruf läuft");
  const f = await fehlerVon(ausfuehren("live.uebergabe", { pfad: "/tmp/h.3mf", name: "Halter", wahl: "einfuegen" }, kontext()));
  assert.equal(f.kuerzel, "belegt");
  assert.deepEqual(gewaehlt, []);
  loslassen!();
  await lang;
  const r = (await ausfuehren("live.uebergabe", { pfad: "/tmp/h.3mf", name: "Halter", wahl: "einfuegen" }, kontext())) as { wahl: string };
  assert.equal(r.wahl, "einfuegen");
  assert.deepEqual(gewaehlt, ["einfuegen:Halter"]);
  liveBeenden();
});

console.log(`\nAlle ${n} Live-Tests (Abschnitt E) bestanden (Kern: ${kernArt}).`);
process.exit(0);
