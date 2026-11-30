// Live-Modus mit Zeiger – der Kern, DOM-frei: Tempo und Budgets, das Vorspiel (Werkzeug, Picks, Zahlen) als
// Etappen für eine Bühne, Pause/Stopp/Auto-Pause (der Nutzer hat Vorrang), die Liste der Schritte mit „bis hier zurück“, der
// Auftrag und die Übergabe aus der unsichtbaren Instanz. Die Bühne (app/live/buehne.ts) zeichnet; Tests setzen eine
// Attrappe (scripts/live-test.ts) – sie zählt die geplanten Zeiten, ohne zu warten.
//
// Einhängen: liveStarten(bühne) setzt die Haken im Verteiler (verteiler.ts): vor jedem ändernden Aufruf eines
// Fern-Clients `freigabe` (Pause/Stopp, vor der Schlange), danach `beginnen` – das gibt dem Aufruf sein LiveKontext
// (kx.live) mit Vorspiel, Tippen, Stapelschritt und Haltepunkt. Ohne Bühne (Tests, unsichtbare Instanz, Browser) sind
// die Haken nicht gesetzt: kein Vorspiel, keine Pause, keine Leiste.

import { computed, signal } from "@preact/signals";
import { beiSchritt, mitHerkunft, mitSperreUmgehen, stand, uebernehmen, verlaufEintraege, zustand } from "../app/zustand.ts";
import { Abbruch, abbrechen as befehlAbbrechen, aktiv } from "../befehle/rahmen.ts";
import { LIVE_TEMPOS, type LiveEinstellung, type LiveTempo } from "../daten/schema.ts";
import type { Eintrag } from "../szene/verlauf.ts";
import type { Zustand } from "../szene/szene.ts";
import { deltaSeit, ereignisMelden } from "./ereignisse.ts";
import { DURCH_STOPP } from "./marken.ts";
import type { LiveBild, Vec3 } from "./protokoll.ts";
import {
  clientAnzeige,
  FernFehler,
  type FernKontext,
  fehlerBild,
  fernBelegt,
  fernGesperrt,
  type LiveAufrufHaken,
  type LiveFeld,
  type LiveHaken,
  type LiveKontext,
  type LiveLeuchten,
  type LiveVorspielPlan,
  liveHakenSetzen,
} from "./verteiler.ts";
import { inAllenSprachen } from "../sprache/sprache.ts";

export { LIVE_TEMPOS };
export type { LiveTempo };

// ── Tempo ───────────────────────────────────────────────────────────────────────────────────────────

export interface TempoWerte {
  gleitenMs: number; // ein Weg des Zeigers
  klickMs: number; // Klickwelle, Leuchten des Knopfs
  tippenZeichenProS: number;
  nachMs: number; // Pause nach dem Schritt (Lernen: mit Erklärung)
  budgetMs: number; // je Aufruf: Werkzeug + Picks + Zahlen
  stapelSchrittMs: number; // je Schritt eines Stapels
  stapelGesamtMs: number; // alle Schritte zusammen
}
export const TEMPO: Readonly<Record<LiveTempo, TempoWerte>> = Object.freeze({
  lernen: { gleitenMs: 1000, klickMs: 350, tippenZeichenProS: 8, nachMs: 1200, budgetMs: 12_000, stapelSchrittMs: 4000, stapelGesamtMs: 60_000 },
  normal: { gleitenMs: 450, klickMs: 200, tippenZeichenProS: 25, nachMs: 200, budgetMs: 2500, stapelSchrittMs: 1000, stapelGesamtMs: 8000 },
  schnell: { gleitenMs: 200, klickMs: 100, tippenZeichenProS: 60, nachMs: 0, budgetMs: 1000, stapelSchrittMs: 400, stapelGesamtMs: 3000 },
  sofort: { gleitenMs: 0, klickMs: 0, tippenZeichenProS: Infinity, nachMs: 0, budgetMs: 0, stapelSchrittMs: 0, stapelGesamtMs: 0 },
});

// Zeiten, die Tests verkürzen (Vorgaben: Pause 30 s, Auto-Pause ohne Frist, Übergabe 120 s, Zeigerrest 20 s)
export const ZEITEN = { pauseMaxMs: 30_000, uebergabeMs: 120_000, serieRuheMs: 20_000, freigabeMs: 120_000 };

export const LIVE_STANDARD: LiveEinstellung = Object.freeze({ zeiger: true, tempo: "normal", leiste: true, kameraFolgen: false, autoPause: true });

// ── Bühne ────────────────────────────────────────────────────────────────────────────────────────────────

export interface Punkt2 {
  x: number;
  y: number;
}
export interface Rechteck {
  x: number;
  y: number;
  b: number;
  h: number;
}
export const mitte = (r: Rechteck): Punkt2 => ({ x: r.x + r.b / 2, y: r.y + r.h / 2 });

// Eine Etappe des Vorspiels; ms ist die geplante Dauer (nach dem Budget)
export type Etappe =
  | { art: "gleiten"; nach: Punkt2; ms: number; text?: string } // Zeiger gleitet; text neben dem Zeiger (Befehlsname)
  | { art: "klick"; ms: number; ziel?: Rechteck } // Klickwelle; ziel leuchtet (`.agent-ziel`)
  | { art: "tippen"; ziel: Rechteck; text: string; ms: number; feld?: string } // Zeichen für Zeichen (Suche bzw. Feld)
  | { art: "treffer"; ziel: Rechteck; text: string; ms: number } // die Trefferzeile der Suche leuchtet
  | { art: "leuchten"; hervor: LiveLeuchten; ms: number } // Teile in Agentenfarbe (3D)
  | { art: "warten"; ms: number; text?: string }; // nach dem Schritt, im Tempo Lernen mit Erklärung

export interface Umgebung {
  knopf(befehl: string): Rechteck | null; // sichtbares [data-befehl="<id>"]
  suche(): Rechteck | null; // [data-befehl-suche]
  feld(id: string): Rechteck | null; // [data-feld="<id>"]
  projizieren(p: Vec3): Punkt2 | null; // Welt-mm → Bildschirm
}
export interface Buehne extends Umgebung {
  // Spielt eine Etappe ab und kehrt nach etappe.ms zurück (0: sofort, nur die Anzeige springt)
  ausfuehren(e: Etappe, signal: AbortSignal): Promise<void>;
  // Nach dem Vorspiel: Zeiger blendet sich aus
  ende(): void;
  // Kamera folgen: neue Objekte weich einpassen
  kameraFolgen?(ids: readonly string[]): void;
  reduzierteBewegung?(): boolean;
}

// ── Zustand ──────────────────────────────────────────────────────────────────────────────────────────────

export const liveBuehne = signal<Buehne | null>(null);
export const liveAktiv = computed(() => liveBuehne.value !== null);
export const liveKonfig = signal<LiveEinstellung>({ ...LIVE_STANDARD });
// Einstellungen, die der Nutzer selbst in der Leiste gewählt hat – Claude ändert sie nicht („seine Wahl gewinnt“)
export const liveNutzerWahl = signal<ReadonlySet<keyof LiveEinstellung>>(new Set());
export const livePause = signal<{ grund: "nutzer" | "auto"; seit: number; stand: number } | null>(null);
export const liveGestoppt = signal(false);
export interface LiveAuftrag {
  titel: string;
  seit: number;
  fertig: boolean;
  start: WeakRef<Zustand> | null; // Zustand vor dem Auftrag – „Alles zurück“
  schritte: number; // Zähler beim Start
}
export const liveAuftrag = signal<LiveAuftrag | null>(null);
// Was Claude gerade tut (Zeile 1 der Leiste): Aufruf, Schritt und Stapel
export interface LiveLaeuft {
  client: string;
  text: string;
  schritt?: number;
  stapel?: { index: number; von: number };
}
export const liveLaeuft = signal<LiveLaeuft | null>(null);
export const liveAktivitaet = signal(0); // Date.now() der letzten Arbeit von Claude (Leiste: nach 20 s ohne Auftrag und ohne verbundenen Client aus; 0 = vom Nutzer geschlossen)
export const liveVorspielt = signal(0); // laufende Vorspiele (Auto-Pause greift nur dann)
export const liveGehalten = signal(0); // Aufrufe, die an der Pause warten

// Wird die Wahl in der Leiste gespeichert (Einstellungen)? Setzt die App.
let konfigSpeichern: ((wahl: Partial<LiveEinstellung>) => void) | null = null;

export function liveKonfigSetzen(teil: Partial<LiveEinstellung>, von: "nutzer" | "fern"): { ignoriert: { was: string; grund: string }[] } {
  const ignoriert: { was: string; grund: string }[] = [];
  const neu: LiveEinstellung = { ...liveKonfig.peek() };
  const eigene = new Set(liveNutzerWahl.peek());
  for (const [k, v] of Object.entries(teil) as [keyof LiveEinstellung, never][]) {
    if (v === undefined) continue;
    if (von === "fern" && eigene.has(k)) {
      ignoriert.push({ was: k, grund: "Der Nutzer hat das selbst in der Leiste gewählt" });
      continue;
    }
    (neu as unknown as Record<string, unknown>)[k] = v;
    if (von === "nutzer") eigene.add(k);
  }
  if (von === "nutzer") liveNutzerWahl.value = eigene;
  const geaendert = JSON.stringify(neu) !== JSON.stringify(liveKonfig.peek());
  liveKonfig.value = neu;
  // Gespeichert wird nur, was der Nutzer selbst gewählt hat – Claudes flüchtige Wahl (live.setzen) bleibt in dieser Sitzung
  if (geaendert && von === "nutzer") konfigSpeichern?.(Object.fromEntries([...eigene].map((k) => [k, neu[k]])) as Partial<LiveEinstellung>);
  if (geaendert) ereignisMelden("live", von, `Live: ${Object.keys(teil).join(", ")} → ${Object.values(teil).join(", ")}`);
  return { ignoriert };
}

// Gespeicherte Einstellungen stammen vom Nutzer (die Leiste speichert nur seine Wahl, sonst der Einstellungsdialog): was
// vom Standard abweicht, gilt als seine Wahl – auch nach einem Neustart (Claude ändert es nicht, reduzierte Bewegung
// erzwingt dann nicht Sofort)
export function liveNutzerWahlAusEinstellung(l: LiveEinstellung): void {
  const dazu = (Object.keys(LIVE_STANDARD) as (keyof LiveEinstellung)[]).filter((k) => l[k] !== undefined && l[k] !== LIVE_STANDARD[k]);
  if (dazu.some((k) => !liveNutzerWahl.peek().has(k))) liveNutzerWahl.value = new Set([...liveNutzerWahl.peek(), ...dazu]);
}

// Bei prefers-reduced-motion gilt Sofort, solange der Nutzer nichts anderes wählt
export function tempoWirksam(): LiveTempo {
  const k = liveKonfig.peek();
  if (!liveNutzerWahl.peek().has("tempo") && liveBuehne.peek()?.reduzierteBewegung?.()) return "sofort";
  return k.tempo;
}

export function liveLesen(): LiveBild {
  const k = liveKonfig.peek();
  const p = livePause.peek();
  const a = liveAuftrag.peek();
  const u = liveUebergabe.peek();
  return {
    aktiv: liveBuehne.peek() !== null,
    tempo: tempoWirksam(),
    zeiger: k.zeiger,
    kameraFolgen: k.kameraFolgen,
    pausiert: p !== null,
    ...(p && { grund: p.grund }),
    gestoppt: liveGestoppt.peek(),
    ...(a && { auftrag: a.titel, ...(a.fertig && { fertig: true }) }),
    schritte: schrittZahl(),
    ...(u && { uebergabe: { name: u.name, pfad: u.pfad } }),
    ...(liveNutzerWahl.peek().size && { nutzerGewaehlt: [...liveNutzerWahl.peek()] }),
  };
}

// ── Nutzer: Pause, Weiter, Stopp ────────────────────────────────────────────────────────────────────

const weckerListe = new Set<() => void>();
const wecken = () => {
  for (const w of [...weckerListe]) w();
};

export function livePauseSetzen(grund: "nutzer" | "auto"): void {
  if (livePause.peek()) return;
  livePause.value = { grund, seit: Date.now(), stand: stand.peek() };
  ereignisMelden("live", "nutzer", grund === "auto" ? "Pausiert – du bist dran" : "Pausiert");
}
export function liveWeiter(): void {
  if (!livePause.peek()) return;
  livePause.value = null;
  ereignisMelden("live", "nutzer", "Weiter");
  wecken();
}
// Grund des Abbruchs bei Stopp: anders als Esc („nutzer“, der Nutzer übernimmt) setzt ein Stapel/Rezept dann zurück – nichts
// halb übernommen; der Aufruf endet mit `gestoppt`
export const STOPP_GRUND = DURCH_STOPP;
export function liveStopp(): void {
  liveGestoppt.value = true;
  livePause.value = null;
  ereignisMelden("live", "nutzer", "Gestoppt");
  for (const a of [...aufrufe]) a.ctrl.abort(new Abbruch(STOPP_GRUND));
  // ein offener Fernbefehl (offenLassen) endet auch – sonst bliebe die Verlaufsleiste fern-gesperrt
  if (aktiv.peek()?.quelle === "fern") befehlAbbrechen("nutzer");
  wecken();
}
// „Claude darf weiter“ (Leiste) bzw. live.freigeben – dann nach dem Ja des Nutzers in der Leiste (liveFreigabeBitten)
export function liveFreigeben(von: "nutzer" | "fern" = "nutzer"): void {
  if (liveFreigabeFrage.peek()) freigabeEnde("frei");
  if (!liveGestoppt.peek()) return;
  liveGestoppt.value = false;
  ereignisMelden("live", von, "Claude darf weiter");
}

// ── live.freigeben fragt den Nutzer (1.0) ─────────────────────────────────────────────────────────────────────
// Statt still freizugeben, steht in der Leiste „Claude möchte weitermachen – erlauben?“ (Ja / Nein). Der Aufruf wartet auf
// die Antwort, höchstens fristMs: „frei“ (Ja oder „Claude darf weiter“), „nein“, „frist“ (keine Antwort – die Frage
// verschwindet, Claude bleibt gestoppt). Ohne Fenster (unsichtbare Instanz) gibt es weder Stopp noch jemanden zu fragen.
export const liveFreigabeFrage = signal<{ client: string; seit: number } | null>(null);
type FreigabeErgebnis = "frei" | "nein" | "frist";
let freigabeWartet: ((r: FreigabeErgebnis) => void) | null = null;
function freigabeEnde(r: FreigabeErgebnis) {
  const w = freigabeWartet;
  freigabeWartet = null;
  liveFreigabeFrage.value = null;
  w?.(r);
}
export function liveFreigabeBitten(client: string, signal: AbortSignal, fristMs: number): Promise<FreigabeErgebnis> {
  if (!liveGestoppt.peek()) return Promise.resolve("frei");
  if (!liveBuehne.peek()) {
    liveFreigeben("fern");
    return Promise.resolve("frei");
  }
  if (freigabeWartet) freigabeEnde("frist"); // eine neue Frage ersetzt die alte
  liveFreigabeFrage.value = { client, seit: Date.now() };
  ereignisMelden("live", "fern", `${client} fragt, ob es weitergehen darf`);
  return new Promise((fertig, fehler) => {
    const uhr = setTimeout(() => freigabeEnde("frist"), Math.max(0, fristMs));
    const ab = () => {
      if (freigabeWartet !== eigen) return;
      clearTimeout(uhr);
      freigabeWartet = null;
      liveFreigabeFrage.value = null;
      fehler(signal.reason);
    };
    const eigen = (r: FreigabeErgebnis) => {
      clearTimeout(uhr);
      signal.removeEventListener("abort", ab);
      fertig(r);
    };
    freigabeWartet = eigen;
    if (signal.aborted) return ab();
    signal.addEventListener("abort", ab, { once: true });
  });
}
// Antwort des Nutzers in der Leiste
export function liveFreigabeAntwort(ja: boolean): void {
  if (!liveFreigabeFrage.peek()) return;
  if (ja) {
    liveFreigeben("nutzer");
    return;
  }
  ereignisMelden("live", "nutzer", "Claude bleibt gestoppt");
  freigabeEnde("nein");
}
// Esc: bricht ein laufendes Vorspiel ab (der Befehl selbst läuft dann noch nicht); ein laufender Befehl bricht über
// tastatur.ts ab. true: es gab etwas abzubrechen.
// Auch Aufrufe, die an der Pause warten (vor der Schlange oder an einem Haltepunkt), brechen ab.
export function liveEsc(): boolean {
  let n = 0;
  for (const a of aufrufe) if (a.vorspielt > 0 || a.gehalten) (a.ctrl.abort(new Abbruch("nutzer")), n++);
  for (const c of [...gehalteneFreigaben]) (c.abort(new Abbruch("nutzer")), n++);
  return n > 0;
}
// Ein Klick/eine Taste des Nutzers außerhalb der Leiste: während eines Vorspiels friert Claude ein – bis er
// „Weiter“ drückt. Kamera drehen und zoomen zählt nicht (ruft die App nicht auf).
export function liveNutzerEingriff(): boolean {
  if (!liveKonfig.peek().autoPause || livePause.peek() || liveGestoppt.peek()) return false;
  if (liveVorspielt.peek() === 0) return false;
  livePauseSetzen("auto");
  return true;
}

// Wartet auf „Weiter“ (oder Stopp), höchstens maxMs: "weiter" | "zeit" | "gestoppt"
export function warteBisWeiter(signal: AbortSignal, maxMs: number): Promise<"weiter" | "zeit" | "gestoppt"> {
  return new Promise((fertig, fehler) => {
    const jetzt = (): "weiter" | "gestoppt" | null => (liveGestoppt.peek() ? "gestoppt" : livePause.peek() ? null : "weiter");
    const sofort = jetzt();
    if (sofort) return fertig(sofort);
    if (signal.aborted) return fehler(signal.reason);
    const ende = (r: "weiter" | "zeit" | "gestoppt") => {
      clearTimeout(uhr);
      weckerListe.delete(pruefen);
      signal.removeEventListener("abort", ab);
      fertig(r);
    };
    const pruefen = () => {
      const r = jetzt();
      if (r) ende(r);
    };
    const ab = () => {
      clearTimeout(uhr);
      weckerListe.delete(pruefen);
      fehler(signal.reason);
    };
    const uhr = setTimeout(() => ende("zeit"), maxMs);
    weckerListe.add(pruefen);
    signal.addEventListener("abort", ab, { once: true });
  });
}

// Höchstens so lange an der Pause warten: 30 s, aber nie über die Frist des Transports hinaus (zeitlimitMs ab Eingang,
// z. B. 10 s bei auswahl.setzen) – sonst antwortete der Transport „zeitlimit“ statt „pausiert“
const FRIST_RESERVE_MS = 1500;
export function pauseFrist(zeitlimitMs: number, seitMs: number): number {
  if (!(zeitlimitMs > 0)) return ZEITEN.pauseMaxMs;
  return Math.max(0, Math.min(ZEITEN.pauseMaxMs, zeitlimitMs - seitMs - FRIST_RESERVE_MS));
}

const gestopptFehler = () => new FernFehler("gestoppt", "Der Nutzer hat Claude gestoppt – frag ihn, bevor du weitermachst", { hinweis: "Den Nutzer fragen; weiter erst nach seinem OK (formwerk_live {freigeben: true} bzw. „Claude darf weiter“ in der Leiste)" });
const pausiertFehler = () => new FernFehler("pausiert", "Der Nutzer hat angehalten – wartet auf „Weiter“", { hinweis: 'formwerk_warten {bis: "weiter"}, dann den Aufruf wiederholen' });

// Was der Nutzer seit `von` getan hat (für das Ergebnis eines gehaltenen Aufrufs): „Der Nutzer hat … (Stand 120 → 124)“
export function nutzerHinweise(von: number): string[] {
  const jetzt = stand.peek();
  if (jetzt === von) return [];
  const delta = deltaSeit(von);
  const seine = delta?.schritte.filter((s) => s.quelle === "nutzer" && !inAllenSprachen("Auswahl").includes(s.name)) ?? [];
  if (delta && !seine.length) return [];
  const namen = [...new Set(seine.map((s) => s.name))].slice(0, 5);
  return [`Der Nutzer hat zwischendurch gearbeitet${namen.length ? `: ${namen.map((n) => `„${n}“`).join(", ")}` : ""} (Stand ${von} → ${jetzt}) – Bezüge prüfen`];
}

// ── Planung des Vorspiels (rein) ─────────────────────────────────────────────────────────────────────────

// Erster, mittlerer und letzter Eintrag (ohne Doppelte): höchstens 3 Stopps
export function dreiStopps<T>(liste: readonly T[]): T[] {
  if (liste.length <= 3) return [...liste];
  return [liste[0]!, liste[Math.floor((liste.length - 1) / 2)]!, liste[liste.length - 1]!];
}

const gesamt = (e: readonly Etappe[]) => e.reduce((s, x) => s + x.ms, 0);
function skalieren(etappen: Etappe[], budgetMs: number): Etappe[] {
  const g = gesamt(etappen);
  if (g <= budgetMs || g === 0) return etappen;
  const f = Math.max(0, budgetMs) / g;
  return etappen.map((e) => ({ ...e, ms: Math.floor(e.ms * f) }));
}

// Werkzeug (Knopf oder Suche) → Picks → Leuchten → Pause. Passt es nicht ins Budget, werden die Wege kürzer (leg_times).
// Sofort: alles springt (0 ms). Mit tippt reserviert das Budget 30 % für die Zahlen.
export function etappenPlanen(plan: LiveVorspielPlan, tempo: LiveTempo, u: Umgebung, budgetMs: number): { etappen: Etappe[]; gesamtMs: number } {
  const t = TEMPO[tempo];
  const sofort = tempo === "sofort";
  const ms = (x: number) => (sofort ? 0 : x);
  const e: Etappe[] = [];
  const knopf = plan.ohneWerkzeug ? null : u.knopf(plan.befehl);
  const suche = knopf || plan.ohneWerkzeug ? null : u.suche();
  if (knopf) {
    e.push({ art: "gleiten", nach: mitte(knopf), ms: ms(t.gleitenMs), text: plan.name }, { art: "klick", ms: ms(t.klickMs), ziel: knopf });
  } else if (suche) {
    const tippen = sofort ? 0 : Math.ceil((plan.name.length / t.tippenZeichenProS) * 1000);
    e.push(
      { art: "gleiten", nach: mitte(suche), ms: ms(t.gleitenMs), text: "Suche" },
      { art: "tippen", ziel: suche, text: plan.name, ms: tippen },
      { art: "treffer", ziel: suche, text: plan.name, ms: ms(t.klickMs) },
      { art: "klick", ms: ms(t.klickMs), ziel: suche },
    );
  }
  const stopps = dreiStopps(plan.punkte ?? []).flatMap((p) => u.projizieren(p) ?? []);
  stopps.forEach((p, i) => {
    e.push({ art: "gleiten", nach: p, ms: ms(t.gleitenMs), ...(i === 0 && { text: plan.name }) });
    if (i === 0 && plan.hervor) e.push({ art: "leuchten", hervor: plan.hervor, ms: ms(t.klickMs) });
  });
  if (!stopps.length && plan.hervor) e.push({ art: "leuchten", hervor: plan.hervor, ms: ms(t.klickMs) });
  const text = tempo === "lernen" ? [plan.erklaerung, plan.beschreibung].filter(Boolean).join(" – ") : undefined;
  if (t.nachMs > 0 || sofort) e.push({ art: "warten", ms: ms(t.nachMs), ...(text && { text }) });
  const frei = budgetMs * (plan.tippt ? 0.7 : 1);
  const s = sofort ? e : skalieren(e, frei);
  return { etappen: s, gesamtMs: gesamt(s) };
}

// Zahlen in höchstens 2 Feldern: je Feld hinfahren und tippen; der Rest wird sofort gesetzt
export function tippenPlanen(felder: readonly { id: string; ziel: Rechteck }[], werte: readonly string[], tempo: LiveTempo, budgetMs: number): { etappen: Etappe[]; gesamtMs: number } {
  const t = TEMPO[tempo];
  const sofort = tempo === "sofort";
  const e: Etappe[] = [];
  felder.slice(0, 2).forEach((f, i) => {
    const text = werte[i] ?? "";
    if (!text) return;
    e.push({ art: "gleiten", nach: mitte(f.ziel), ms: sofort ? 0 : Math.floor(t.gleitenMs / 2), text: f.id }, { art: "tippen", ziel: f.ziel, text, ms: sofort ? 0 : Math.ceil((text.length / t.tippenZeichenProS) * 1000), feld: f.id });
  });
  const s = sofort ? e : skalieren(e, budgetMs);
  return { etappen: s, gesamtMs: gesamt(s) };
}

// ── Schritte ────────────────────────────────────────────────────────────────────────────────────────

export interface LiveSchritt {
  id: number;
  client: string; // Anzeigename („Claude“)
  name: string; // Verlaufsname
  erklaerung: string; // „Fase 1 mm · 20 Kanten“ (Lernen: dazu die Katalogbeschreibung)
  notiz?: string;
  status: "laeuft" | "ok" | "fehler";
  fehler?: string;
  stand?: number; // Stand nach dem Schritt
  zustand: WeakRef<Zustand> | null; // ohne Verlauf kein „zurück“: die Referenz hält nichts fest
  zeit: number;
  teile?: LiveSchritt[]; // Stapel: seine Teilschritte
  stapel?: boolean;
}
export const liveSchritte = signal<readonly LiveSchritt[]>([]);
const SCHRITTE_MAX = 100;
let schrittNr = 0;
// Fortlaufend gezählt (Stapel zählen mit ihren Teilschritten): die Liste hält nur die letzten 100, „Fertig: n Schritte“
// darf dadurch nicht schrumpfen
let schritteGezaehlt = 0;
const schrittZahl = () => schritteGezaehlt;

function schrittAnlegen(s: Omit<LiveSchritt, "id" | "zeit">): LiveSchritt {
  const neu: LiveSchritt = { id: ++schrittNr, zeit: Date.now(), ...s };
  if (!s.stapel) schritteGezaehlt++;
  liveAktivitaet.value = neu.zeit;
  liveSchritte.value = [...liveSchritte.peek(), neu].slice(-SCHRITTE_MAX);
  return neu;
}
const schrittAktualisieren = () => (liveSchritte.value = [...liveSchritte.peek()]);

// „Fase · abstand 1 · 20 Kanten“ – aus Name, den ersten Zahlen der Parameter und den gewählten Teilen
export function erklaerungBauen(name: string, parameter: unknown, anzahl?: { kanten?: number; flaechen?: number; objekte?: number }): string {
  const teile: string[] = [name];
  if (parameter && typeof parameter === "object" && !Array.isArray(parameter)) {
    const zahlen = Object.entries(parameter as Record<string, unknown>).filter(([k, v]) => typeof v === "number" && Number.isFinite(v) && !/^(ausgabe|zeitlimit|frist)/.test(k));
    for (const [k, v] of zahlen.slice(0, 2)) teile.push(`${k} ${String(Math.round((v as number) * 1000) / 1000).replace(".", ",")}`);
  }
  if (anzahl?.kanten) teile.push(`${anzahl.kanten} ${anzahl.kanten === 1 ? "Kante" : "Kanten"}`);
  if (anzahl?.flaechen) teile.push(`${anzahl.flaechen} ${anzahl.flaechen === 1 ? "Fläche" : "Flächen"}`);
  if (anzahl?.objekte && anzahl.objekte > 1) teile.push(`${anzahl.objekte} Objekte`);
  return teile.join(" · ");
}

// Stand der Leiste zurücksetzen (Tests, Ende)
export function liveSchritteLeeren(): void {
  schritteGezaehlt = 0;
  liveSchritte.value = [];
  liveAuftrag.value = null;
}

// ── Bis hier zurück ─────────────────────────────────────────────────────────────────────────────────

export type ZurueckPlan = { ok: true; nutzerSchritte: string[]; name: string } | { ok: false; grund: string };
// Rein: wo liegt der Zustand im Verlauf, und welche Schritte des Nutzers kämen danach? Index in den Einträgen (Eintrag
// selbst oder einer seiner Teilschritte); Schritte des Nutzers = Einträge hinter dem Fund bis zum jetzigen.
export function zurueckPlan(eintraege: readonly Eintrag[], aktuell: number, ziel: Zustand | undefined, name: string): ZurueckPlan {
  if (!ziel) return { ok: false, grund: "Der Zustand ist nicht mehr im Verlauf (zu alt oder gekürzt)" };
  // „Zurück zu“ legt einen Eintrag mit demselben Zustand an: der jüngste Fund bis zum jetzigen Stand zählt (sonst
  // nennte ein zweites ↶ das eigene „Zurück zu“ als Arbeit des Nutzers), erst danach einer hinter dem Stand
  const trifft = (e: Eintrag) => e.zustand === ziel || !!e.teil?.some((t) => t.zustand === ziel);
  let i = -1;
  for (let j = Math.min(aktuell, eintraege.length - 1); j >= 0 && i < 0; j--) if (trifft(eintraege[j]!)) i = j;
  if (i < 0) i = eintraege.findIndex(trifft);
  if (i < 0) return { ok: false, grund: "Der Zustand ist nicht mehr im Verlauf (zu alt oder gekürzt)" };
  if (i === aktuell && eintraege[i]!.zustand === ziel) return { ok: false, grund: "Das ist schon der jetzige Stand" };
  const nutzerSchritte = eintraege
    .slice(i + 1, aktuell + 1)
    .filter((e) => e.quelle !== "fern" && !e.nurAuswahl)
    .map((e) => e.name);
  return { ok: true, nutzerSchritte, name };
}

export type ZurueckErgebnis = { ok: true; name: string } | { ok: false; grund: string; nutzerSchritte?: string[]; gesperrt?: true };
// Legt einen NEUEN Verlaufsschritt mit dem damaligen Zustand an (selbst wieder rückgängig zu machen). Eigene
// Schritte des Nutzers dahinter: ohne `bestaetigt` nur die Rückfrage (nutzerSchritte). Die Fern-Sperre der Verlaufsleiste gilt auch hier.
export function liveZurueck(schritt: LiveSchritt | { name: string; zustand: WeakRef<Zustand> | null }, o: { bestaetigt?: boolean } = {}): ZurueckErgebnis {
  if (fernGesperrt()) return { ok: false, grund: "Gesperrt, solange ein Terminal-/MCP-Client einen Befehl bedient – erst Esc", gesperrt: true };
  const v = verlaufEintraege();
  const plan = zurueckPlan(v.eintraege, v.aktuell, schritt.zustand?.deref(), schritt.name);
  if (!plan.ok) return plan;
  if (plan.nutzerSchritte.length && !o.bestaetigt) return { ok: false, grund: `Danach hast du gearbeitet: ${plan.nutzerSchritte.slice(0, 5).join(", ")}`, nutzerSchritte: plan.nutzerSchritte };
  const ziel = schritt.zustand!.deref()!;
  befehlAbbrechen("nutzer");
  mitHerkunft({ quelle: "nutzer" }, () => mitSperreUmgehen(() => uebernehmen(`Zurück zu: ${schritt.name}`, ziel))); // wie Rückgängig (Objekt-Sperre)
  ereignisMelden("live", "nutzer", `Zurück zu: ${schritt.name}`);
  return { ok: true, name: schritt.name };
}
export function liveAllesZurueck(o: { bestaetigt?: boolean } = {}): ZurueckErgebnis {
  const a = liveAuftrag.peek();
  if (!a) return { ok: false, grund: "Kein Auftrag" };
  return liveZurueck({ name: `Auftrag „${a.titel}“`, zustand: a.start }, o);
}

// ── Auftrag ─────────────────────────────────────────────────────────────────────────────────────────

export function liveAuftragSetzen(p: { titel?: string; fertig?: true }): void {
  if (p.titel !== undefined) {
    const v = verlaufEintraege();
    liveAuftrag.value = { titel: p.titel, seit: Date.now(), fertig: false, start: new WeakRef(v.eintraege[v.aktuell]!.zustand), schritte: schrittZahl() };
    ereignisMelden("live", "fern", `Auftrag: ${p.titel}`);
  } else if (p.fertig) {
    const a = liveAuftrag.peek();
    if (a) liveAuftrag.value = { ...a, fertig: true };
    ereignisMelden("live", "fern", a ? `Fertig: ${a.titel}` : "Fertig");
  }
}
// Schritte seit dem Auftrag (Leiste: „Fertig: 7 Schritte“)
export const liveAuftragSchritte = (): number => Math.max(0, schrittZahl() - (liveAuftrag.peek()?.schritte ?? 0));

// ── Aufrufe: Beginn, Ende, Kontext ───────────────────────────────────────────────────────────────────────

interface LiveAufruf {
  kx: FernKontext;
  start: number; // Date.now() beim Beginn (Pause-Frist gegen die Frist des Transports)
  methode: string;
  client: string;
  ctrl: AbortController;
  notiz?: string;
  schrittNotiz?: string;
  plan?: LiveVorspielPlan;
  hinweise: string[];
  vorspielt: number;
  getippt: number; // Felder, die dieser Aufruf (bzw. Stapelschritt) schon getippt hat – höchstens 2
  budgetRestMs: number;
  stapel?: { eltern: LiveSchritt; von: number; index: number; gesamtRestMs: number };
  erfasst: LiveSchritt[];
  gehalten: boolean; // wartet gerade an der Pause (Esc bricht ab)
  still: number; // > 0: eine interne Probe läuft (LiveKontext.still) – ihre Schritte nicht erfassen
}
const aufrufe = new Set<LiveAufruf>();
// Aufrufe, die vor der Schlange an der Pause warten (freigabe) – Esc bricht sie ab
const gehalteneFreigaben = new Set<AbortController>();
let aktuellerAufruf: LiveAufruf | null = null;

const notizVon = (p: unknown): string | undefined => {
  const n = p && typeof p === "object" ? (p as { notiz?: unknown }).notiz : undefined;
  return typeof n === "string" && n.trim() ? n.trim().slice(0, 120) : undefined;
};

async function haltepunkt(a: LiveAufruf): Promise<void> {
  a.kx.signal.throwIfAborted();
  if (liveGestoppt.peek()) throw gestopptFehler();
  const p = livePause.peek();
  if (!p) return;
  // Der Nutzer ist dran: Verlaufsleiste und Co. dürfen nicht gesperrt sein, solange Claude wartet
  const alt = fernBelegt.peek();
  fernBelegt.value = null;
  liveGehalten.value++;
  a.gehalten = true;
  let r: "weiter" | "zeit" | "gestoppt";
  try {
    r = await warteBisWeiter(a.kx.signal, pauseFrist(a.kx.zeitlimitMs, Date.now() - (a.kx.eingang ?? a.start)));
  } finally {
    liveGehalten.value--;
    a.gehalten = false;
    if (!a.kx.signal.aborted) fernBelegt.value = alt;
  }
  if (r === "gestoppt") throw gestopptFehler();
  if (r === "zeit") throw pausiertFehler();
  a.hinweise.push(...nutzerHinweise(p.stand));
}

function budgetFuer(a: LiveAufruf): number {
  return Math.max(0, a.budgetRestMs);
}

async function etappenSpielen(a: LiveAufruf, b: Buehne, etappen: readonly Etappe[]): Promise<number> {
  let verbraucht = 0;
  for (const e of etappen) {
    await haltepunkt(a);
    a.kx.signal.throwIfAborted();
    await b.ausfuehren(e, a.kx.signal);
    verbraucht += e.ms;
  }
  // Der Nutzer kann auch in der letzten Etappe anhalten (Klick, Pause) – dann startet der Befehl erst nach „Weiter“
  await haltepunkt(a);
  return verbraucht;
}

function kontextFuer(a: LiveAufruf): LiveKontext {
  return {
    haltepunkt: () => haltepunkt(a),
    async still(f) {
      a.still++;
      try {
        return await f();
      } finally {
        a.still--;
      }
    },
    async vorspiel(plan) {
      a.plan = plan;
      const b = liveBuehne.peek();
      await haltepunkt(a);
      if (!b || !liveKonfig.peek().zeiger) return;
      const tempo = tempoWirksam();
      if (tempo !== "sofort" && budgetFuer(a) <= 0) return; // Stapel: Budget leer – ohne Vorspiel weiter
      const { etappen } = etappenPlanen(plan, tempo, b, tempo === "sofort" ? 0 : budgetFuer(a));
      if (!etappen.length) return;
      a.vorspielt++;
      liveVorspielt.value++;
      try {
        const ms = await etappenSpielen(a, b, etappen);
        a.budgetRestMs -= ms;
        if (a.stapel) a.stapel.gesamtRestMs -= ms;
      } finally {
        a.vorspielt--;
        liveVorspielt.value--;
        if (!aufrufVorspielt()) b.ende();
      }
    },
    async tippen(felder: readonly LiveFeld[], werte: readonly string[]) {
      const b = liveBuehne.peek();
      await haltepunkt(a);
      if (!b || !liveKonfig.peek().zeiger) return;
      const tempo = tempoWirksam();
      if (tempo !== "sofort" && budgetFuer(a) <= 0) return;
      const frei = 2 - a.getippt; // höchstens 2 Felder je Aufruf (Stapelschritt) – der Rest wird sofort gesetzt
      if (frei <= 0) return;
      const mitRect = felder.slice(0, frei).flatMap((f) => {
        const r = b.feld(f.id);
        return r ? [{ id: f.id, ziel: r }] : [];
      });
      if (!mitRect.length) return;
      const { etappen } = tippenPlanen(mitRect, werte, tempo, tempo === "sofort" ? 0 : budgetFuer(a));
      if (!etappen.length) return;
      a.getippt += mitRect.length;
      a.vorspielt++;
      liveVorspielt.value++;
      try {
        const ms = await etappenSpielen(a, b, etappen);
        a.budgetRestMs -= ms;
        if (a.stapel) a.stapel.gesamtRestMs -= ms;
      } finally {
        a.vorspielt--;
        liveVorspielt.value--;
        if (!aufrufVorspielt()) b.ende();
      }
    },
    async schritt(info) {
      await haltepunkt(a);
      a.schrittNotiz = info.notiz?.trim().slice(0, 120) || undefined;
      a.getippt = 0;
      a.plan = undefined; // ein Schritt ohne Vorspiel (Erzeuger) erbt sonst die Erklärung des vorigen
      const t = TEMPO[tempoWirksam()];
      if (a.stapel) {
        a.stapel.index = info.index;
        if (info.name) a.stapel.eltern.name = info.name;
        if (a.stapel.von !== info.von) {
          a.stapel.von = info.von; // rezept.setzen/aendern: die Zahl der Schritte kennt erst der Stapel
          a.stapel.eltern.erklaerung = stapelErklaerung(info.von);
        }
        a.budgetRestMs = Math.min(t.stapelSchrittMs, Math.max(0, a.stapel.gesamtRestMs));
      }
      liveLaeuft.value = { client: a.client, text: liveAuftrag.peek()?.titel ?? info.text, schritt: info.index + 1, ...(a.stapel && { stapel: { index: info.index + 1, von: info.von } }) };
    },
  };
}
const aufrufVorspielt = () => [...aufrufe].some((x) => x.vorspielt > 0);

// Der Verlauf meldet jeden Schritt; Fern-Schritte (und nur die) kommen in die Leiste. Reine Auswahl zählt nicht.
function schrittErfassen(e: { art: string; name: string; quelle: string; client?: string; stand: number; zustand: Zustand }): void {
  // Neues/geöffnetes Projekt: die Schritte gehörten dem alten – ihr Verlauf ist weg. Der Auftrag bleibt (typisch: Auftrag,
  // neues Projekt, bauen); er zählt ab hier, „Alles zurück“ führt zum geladenen Stand.
  if (e.art === "laden") {
    schritteGezaehlt = 0;
    liveSchritte.value = [];
    const auf = liveAuftrag.peek();
    if (auf) liveAuftrag.value = { ...auf, start: new WeakRef(e.zustand), schritte: 0 };
    return;
  }
  if (e.art !== "schritt" || e.quelle !== "fern") return;
  const v = verlaufEintraege();
  if (v.eintraege[v.aktuell]?.nurAuswahl) return;
  const a = aktuellerAufruf;
  if (a?.still) return; // interne Probe: wird ohnehin zurückgesetzt
  const erkl = a?.plan?.erklaerung ?? e.name;
  const s: Omit<LiveSchritt, "id" | "zeit"> = {
    client: clientAnzeige(e.client ?? a?.client ?? "Claude"),
    name: e.name,
    erklaerung: tempoWirksam() === "lernen" && a?.plan?.beschreibung ? `${erkl} – ${a.plan.beschreibung}` : erkl,
    ...((a?.schrittNotiz ?? a?.notiz) && { notiz: (a?.schrittNotiz ?? a?.notiz)! }),
    status: "ok",
    stand: e.stand,
    zustand: new WeakRef(e.zustand),
  };
  if (a?.stapel) {
    const t: LiveSchritt = { id: ++schrittNr, zeit: Date.now(), ...s };
    schritteGezaehlt++;
    a.stapel.eltern.teile = [...(a.stapel.eltern.teile ?? []), t];
    liveAktivitaet.value = t.zeit;
    a.erfasst.push(t);
    schrittAktualisieren();
  } else {
    const t = schrittAnlegen(s);
    if (a) a.erfasst.push(t);
  }
}

// Methoden, die als Stapel in der Leiste stehen (ein Elternschritt mit Teilschritten): stapel.ausfuehren und das Abspielen
// eines Rezepts. Den Namen und die Zahl der Schritte ersetzt der erste Stapelschritt (kx.live.schritt).
const STAPEL_METHODEN: ReadonlySet<string> = new Set(["stapel.ausfuehren", "rezept.anlegen", "rezept.setzen", "rezept.aendern"]);
const stapelErklaerung = (n: number) => `Stapel mit ${n} ${n === 1 ? "Schritt" : "Schritten"}`;
function stapelKopf(methode: string, params: unknown, client: string): { name: string; von: number } {
  const p = (params ?? {}) as { name?: unknown; id?: unknown; schritte?: unknown };
  const von = Array.isArray(p.schritte) ? p.schritte.length : 0;
  const name = typeof p.name === "string" ? p.name : undefined;
  if (methode === "stapel.ausfuehren") return { name: name ?? `${client}: ${von} ${von === 1 ? "Schritt" : "Schritte"}`, von };
  const id = typeof p.id === "string" ? (zustand.peek().szene.objekte.get(p.id)?.name ?? p.id) : undefined;
  return { name: `Rezept ‚${name ?? id ?? "…"}‘`, von };
}

function beginnen(kx: FernKontext, methode: string, params: unknown, hinweise: string[]): LiveAufrufHaken {
  if (liveGestoppt.peek()) throw gestopptFehler(); // stand in der Schlange, als der Nutzer stoppte
  const ctrl = new AbortController();
  const signal = AbortSignal.any([kx.signal, ctrl.signal]);
  const client = clientAnzeige(kx.client.name);
  const a: LiveAufruf = { kx: undefined as unknown as FernKontext, start: Date.now(), methode, client, ctrl, hinweise: [...hinweise], vorspielt: 0, getippt: 0, budgetRestMs: TEMPO[tempoWirksam()].budgetMs, erfasst: [], gehalten: false, still: 0 };
  const notiz = notizVon(params);
  if (notiz) a.notiz = notiz;
  // Claude arbeitet nach „fertig“ weiter: der Auftrag ist wieder offen
  const auf = liveAuftrag.peek();
  if (auf?.fertig) liveAuftrag.value = { ...auf, fertig: false };
  if (STAPEL_METHODEN.has(methode)) {
    const { name, von: n } = stapelKopf(methode, params, client);
    const eltern = schrittAnlegen({ client, name, erklaerung: stapelErklaerung(n), ...(notiz && { notiz }), status: "laeuft", zustand: null, teile: [], stapel: true });
    a.stapel = { eltern, von: n, index: 0, gesamtRestMs: TEMPO[tempoWirksam()].stapelGesamtMs };
    a.budgetRestMs = Math.min(TEMPO[tempoWirksam()].stapelSchrittMs, a.stapel.gesamtRestMs);
  }
  const live = kontextFuer(a);
  a.kx = { ...kx, signal, live };
  aufrufe.add(a);
  aktuellerAufruf = a;
  liveLaeuft.value = { client, text: liveAuftrag.peek()?.titel ?? (a.stapel?.eltern.name ?? methode), ...(a.stapel && { stapel: { index: 0, von: a.stapel.von } }) };
  liveAktivitaet.value = Date.now();
  const abschliessen = () => {
    liveAktivitaet.value = Date.now();
    aufrufe.delete(a);
    if (aktuellerAufruf === a) aktuellerAufruf = null;
    if (!aufrufe.size) liveLaeuft.value = null;
    liveBuehne.peek()?.ende();
  };
  return {
    kx: a.kx,
    paramsErsetzt(p) {
      const n = notizVon(p);
      if (n) a.notiz = n;
      else delete a.notiz;
      if (a.stapel) {
        if (n) a.stapel.eltern.notiz = n;
        else delete a.stapel.eltern.notiz;
        schrittAktualisieren();
      }
    },
    ende(ergebnis) {
      abschliessen();
      if (a.stapel) {
        const e = a.stapel.eltern;
        e.status = "ok";
        e.stand = stand.peek();
        const v = verlaufEintraege();
        e.zustand = new WeakRef(v.eintraege[v.aktuell]!.zustand);
        schrittAktualisieren();
      }
      if (liveKonfig.peek().kameraFolgen) {
        const neu = ergebnis && typeof ergebnis === "object" ? (ergebnis as { neu?: unknown }).neu : undefined;
        const ids = Array.isArray(neu) ? neu.map((x) => (typeof x === "string" ? x : (x as { id?: string })?.id)).filter((x): x is string => typeof x === "string") : [];
        if (ids.length) liveBuehne.peek()?.kameraFolgen?.(ids);
      }
      if (a.hinweise.length && ergebnis && typeof ergebnis === "object" && !Array.isArray(ergebnis)) {
        const r = ergebnis as Record<string, unknown>;
        const alt = Array.isArray(r.warnungen) ? (r.warnungen as string[]) : [];
        return { ...r, warnungen: [...a.hinweise, ...alt] };
      }
      return ergebnis;
    },
    fehler(f) {
      abschliessen();
      const fb = fehlerBild(f, a.kx.signal);
      const gestoppt = fb.kuerzel === "abgebrochen" && fb.daten?.durch === STOPP_GRUND;
      const text = gestoppt ? "Der Nutzer hat gestoppt" : f instanceof Error ? f.message : String(f);
      const abbruch = f instanceof Abbruch || (f as { kuerzel?: string } | null)?.kuerzel === "abgebrochen";
      if (a.stapel) {
        a.stapel.eltern.status = "fehler";
        a.stapel.eltern.fehler = text;
        // Zurückgesetzt: die Teilschritte gibt es nicht mehr (kein „zurück“, zählen nicht). Blieb es stehen (der Nutzer
        // hat übernommen, beiFehler „stoppen“), bleiben sie im Verlauf – und in der Leiste ✓.
        if (fb.daten?.zurueckgesetzt !== false && a.erfasst.length) {
          for (const t of a.erfasst) (t.zustand = null, (t.status = "fehler"), (t.fehler = "zurückgesetzt"));
          schritteGezaehlt = Math.max(0, schritteGezaehlt - a.erfasst.length);
        }
        schrittAktualisieren();
      } else if (!abbruch || a.erfasst.length === 0) {
        schrittAnlegen({ client, name: a.plan?.name ?? methode, erklaerung: a.plan?.erklaerung ?? a.plan?.name ?? methode, ...(a.notiz && { notiz: a.notiz }), status: "fehler", fehler: text, zustand: null });
      }
      // Stopp: `gestoppt` mit dem Ausgang (ein Stapel ist zurückgesetzt, ein einzelner Befehl nie übernommen)
      if (gestoppt) {
        const d = { ...fb.daten, ausgang: fb.daten?.ausgang ?? "abgebrochen", ...gestopptFehler().daten };
        return mitHinweisen(new FernFehler("gestoppt", `Der Nutzer hat Claude gestoppt – ${fb.text}`, d), a.hinweise);
      }
      return mitHinweisen(f, a.hinweise);
    },
  };
}

// „Der Nutzer hat zwischendurch gearbeitet …“ auch im Fehler eines gehaltenen Aufrufs (daten.warnungen)
function mitHinweisen(f: unknown, hinweise: readonly string[]): unknown {
  if (!hinweise.length) return f;
  const fb = fehlerBild(f);
  const alt = Array.isArray(fb.daten?.warnungen) ? (fb.daten.warnungen as string[]) : [];
  return new FernFehler(fb.kuerzel, fb.text, { ...fb.daten, warnungen: [...hinweise, ...alt] });
}

const haken: LiveHaken = {
  async freigabe(kx, _methode) {
    if (liveGestoppt.peek()) throw gestopptFehler();
    const p = livePause.peek();
    if (!p) return [];
    liveGehalten.value++;
    const ctrl = new AbortController(); // Esc bricht auch hier ab
    gehalteneFreigaben.add(ctrl);
    let r: "weiter" | "zeit" | "gestoppt";
    try {
      r = await warteBisWeiter(AbortSignal.any([kx.signal, ctrl.signal]), pauseFrist(kx.zeitlimitMs, Date.now() - (kx.eingang ?? Date.now())));
    } finally {
      liveGehalten.value--;
      gehalteneFreigaben.delete(ctrl);
    }
    if (r === "gestoppt") throw gestopptFehler();
    if (r === "zeit") throw pausiertFehler();
    return nutzerHinweise(p.stand);
  },
  beginnen,
  pausiert: () => livePause.peek() !== null,
};

// Für Tests: die Haken, die liveStarten in den Verteiler hängt
export const liveVerteilerHaken: LiveHaken = haken;

// ── Übergabe ────────────────────────────────────────────────────────────────────────────────────────

export type UebergabeWahl = "einfuegen" | "oeffnen" | "spaeter";
export interface UebergabeErgebnis {
  wahl: UebergabeWahl | "wartet";
  pfad: string;
  name: string;
  neu?: string[];
  stand?: number;
  ersetzt?: true; // eine neuere Übergabe hat diese Frage ersetzt
  grund?: string; // warum eine im Chat gewählte Übergabe doch wartet (Nachfrage abgebrochen, Datei nicht lesbar …)
}
export const liveUebergabe = signal<{ name: string; pfad: string; seit: number } | null>(null);
// Führt die Wahl des Nutzers aus (die App: lesen, einfügen bzw. öffnen mit Nachfrage bei Ungespeichertem)
let uebergabeAusfuehrer: ((wahl: "einfuegen" | "oeffnen", u: { name: string; pfad: string }) => Promise<{ neu?: string[]; stand?: number }>) | null = null;
export const uebergabeAusfuehrerSetzen = (f: typeof uebergabeAusfuehrer): void => void (uebergabeAusfuehrer = f);
let uebergabeWartet: ((e: UebergabeErgebnis) => void) | null = null;

// live.uebergabe: die Leiste fragt; wartet höchstens fristMs auf die Wahl (dann „wartet“, die Frage bleibt stehen)
// Eine noch wartende ältere Übergabe antwortet sofort „ersetzt“ – die Leiste zeigt nur eine Frage, die Wahl des Nutzers gilt der gezeigten.
export function liveUebergabeBitten(p: { name: string; pfad: string }, signal: AbortSignal, fristMs: number): Promise<UebergabeErgebnis> {
  const alt = liveUebergabe.peek();
  if (alt && uebergabeWartet) uebergabeWartet({ wahl: "wartet", pfad: alt.pfad, name: alt.name, ersetzt: true });
  liveUebergabe.value = { ...p, seit: Date.now() };
  ereignisMelden("live", "fern", `Übergabe: ${p.name}`);
  return new Promise((fertig) => {
    const ende = (e: UebergabeErgebnis) => {
      clearTimeout(uhr);
      signal.removeEventListener("abort", ab);
      if (uebergabeWartet === ende) uebergabeWartet = null;
      fertig(e);
    };
    const warten = () => ende({ wahl: "wartet", pfad: p.pfad, name: p.name });
    const ab = warten;
    const uhr = setTimeout(warten, fristMs);
    signal.addEventListener("abort", ab, { once: true });
    uebergabeWartet = ende;
  });
}
// Der Nutzer hat schon im Chat gewählt (live.uebergabe {wahl}): die App führt es aus wie aus der Leiste – einfügen als sein
// Schritt „Von Claude übernommen: …“, öffnen mit seiner Nachfrage bei Ungespeichertem. Klappt es nicht (abgebrochen),
// steht die Frage danach in der Leiste und das Ergebnis heißt „wartet“.
export async function liveUebergabeGewaehlt(wahl: "einfuegen" | "oeffnen", u: { name: string; pfad: string }): Promise<UebergabeErgebnis> {
  if (!uebergabeAusfuehrer) throw new FernFehler("kein_fenster", "Keine Übergabe möglich (Oberfläche fehlt)");
  if (uebergabeLaeuft) throw new FernFehler("belegt", "Der Nutzer führt gerade eine Übergabe aus der Leiste aus", { hinweis: "kurz warten, dann live.lesen" });
  // live.uebergabe läuft ohne Sperre (nicht ändernd): ändert gerade ein anderer Fernaufruf die Szene, nicht dazwischen
  // einfügen und schon gar nicht seinen Befehl als „Nutzer bricht ab“ beenden
  const fb = fernBelegt.peek();
  if (fb) throw new FernFehler("belegt", `${fb.client} arbeitet gerade (${fb.methode}) – die Übergabe danach wählen`, { hinweis: "kurz warten, dann erneut" });
  uebergabeLaeuft = true; // dieselbe Sperre wie die Leiste: nie zweimal einfügen
  try {
    if (wahl === "einfuegen") befehlAbbrechen("nutzer"); // wie „bis hier zurück“ (siehe uebergabeAusfuehren)
    let r: { neu?: string[]; stand?: number };
    try {
      r = await uebergabeAusfuehrer(wahl, u);
    } catch (f) {
      // Die Frage steht danach in der Leiste – eine andere, die dort noch wartet, ist damit ersetzt (wie bei liveUebergabeBitten)
      const alt = liveUebergabe.peek();
      if (alt && alt.pfad !== u.pfad && uebergabeWartet) {
        const warten = uebergabeWartet;
        uebergabeWartet = null;
        warten({ wahl: "wartet", pfad: alt.pfad, name: alt.name, ersetzt: true });
      }
      liveUebergabe.value = { ...u, seit: Date.now() };
      return { wahl: "wartet", pfad: u.pfad, name: u.name, grund: f instanceof Error ? f.message : String(f) };
    }
    ereignisMelden("live", "nutzer", wahl === "einfuegen" ? `Übernommen: ${u.name}` : `Geöffnet: ${u.name}`);
    const e: UebergabeErgebnis = { wahl, pfad: u.pfad, name: u.name, ...r };
    // Stand dieselbe Übergabe schon in der Leiste: erledigt – die Frage verschwindet, ein wartender Aufruf erfährt die Wahl
    if (liveUebergabe.peek()?.pfad === u.pfad) {
      liveUebergabe.value = null;
      uebergabeWartet?.(e);
    }
    return e;
  } finally {
    uebergabeLaeuft = false;
  }
}
// Der Nutzer wählt in der Leiste
let uebergabeLaeuft = false;
export async function liveUebergabeWaehlen(wahl: UebergabeWahl): Promise<UebergabeErgebnis | null> {
  const u = liveUebergabe.peek();
  if (!u || uebergabeLaeuft) return null; // läuft schon (Doppelklick): nicht zweimal einfügen
  uebergabeLaeuft = true;
  try {
    return await uebergabeAusfuehren(wahl, u);
  } finally {
    uebergabeLaeuft = false;
  }
}
async function uebergabeAusfuehren(wahl: UebergabeWahl, u: { name: string; pfad: string }): Promise<UebergabeErgebnis> {
  const grund = { pfad: u.pfad, name: u.name };
  if (wahl === "spaeter") {
    const e: UebergabeErgebnis = { wahl: "spaeter", ...grund };
    uebergabeWartet?.(e);
    return e;
  }
  if (!uebergabeAusfuehrer) throw new Error("Keine Übergabe möglich (Oberfläche fehlt)");
  // Ein offener Befehl endet vorher (wie „bis hier zurück“): ein ersetzender Schritt (Greifen) überschriebe sonst das Eingefügte
  if (wahl === "einfuegen") befehlAbbrechen("nutzer");
  const r = await uebergabeAusfuehrer(wahl, grund);
  liveUebergabe.value = null;
  const e: UebergabeErgebnis = { wahl, ...grund, ...r };
  ereignisMelden("live", "nutzer", wahl === "einfuegen" ? `Übernommen: ${u.name}` : `Geöffnet: ${u.name}`);
  uebergabeWartet?.(e);
  return e;
}

// ── Start/Ende ───────────────────────────────────────────────────────────────────────────────────────────

let schrittAb: (() => void) | null = null;
// Bühne einhängen: Haken im Verteiler, Schritte aus dem Verlauf. Gibt die Abmeldung zurück.
export function liveStarten(b: Buehne, o: { speichern?: (wahl: Partial<LiveEinstellung>) => void } = {}): () => void {
  liveBuehne.value = b;
  konfigSpeichern = o.speichern ?? null;
  liveHakenSetzen(haken);
  schrittAb?.();
  schrittAb = beiSchritt((e) => schrittErfassen(e));
  return liveBeenden;
}
export function liveBeenden(): void {
  schrittAb?.();
  schrittAb = null;
  liveHakenSetzen(null);
  liveBuehne.value = null;
  konfigSpeichern = null;
  for (const a of [...aufrufe]) a.ctrl.abort(new Abbruch("ende"));
  aufrufe.clear();
  aktuellerAufruf = null;
  livePause.value = null;
  liveGestoppt.value = false;
  liveVorspielt.value = 0;
  liveGehalten.value = 0;
  liveLaeuft.value = null;
  liveUebergabe.value = null;
  uebergabeAusfuehrer = null;
  uebergabeWartet = null;
  if (freigabeWartet) freigabeEnde("frist");
  liveFreigabeFrage.value = null;
  liveNutzerWahl.value = new Set();
  liveKonfig.value = { ...LIVE_STANDARD };
  liveSchritteLeeren();
  wecken();
}

// aktiv() nur zur Information: läuft ein Befehl von Claude (für die Anzeige)?
export const liveBefehlLaeuft = (): boolean => aktiv.peek()?.quelle === "fern";
