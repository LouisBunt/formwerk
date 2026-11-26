import { parameterAnmelden, parameterAufloesen } from "./parameter.ts";
// Fern-Befehle (docs/fernsteuerung.md#kurzschrift, #offen-lassen): befehl.ausfuehren startet einen Befehl des Rahmens
// mit der Quelle „fern“ und beantwortet seine Fragen der Reihe nach mit Skript-Antworten (Kurzschrift: antwort.ts) –
// wie ein Nutzer, der klickt und tippt. befehl.antworten führt einen offen gelassenen weiter, befehl.anforderung liest die offene Frage,
// befehl.abbrechen beendet ihn. DOM-frei wie methoden-szene.ts (Node-Test: scripts/fern-befehl-test.ts).
//
// Skripte verlieren nichts still: fehlt eine Antwort, passt eine nicht oder lehnt der Befehl sie ab (k.ablehnen,
// z. B. Lochort neben dem Körper), bricht der Befehl ab – nichts übernommen – und der Fehler beschreibt die offene
// Frage samt passender Kurzschrift, damit sich ein LLM selbst korrigieren kann. Mit offenLassen bleibt er stattdessen
// offen („wartet“), bis befehl.antworten, befehl.abbrechen, die Frist oder der Nutzer ihn beendet.
//
// Der Nutzer hat Vorrang: läuft sein Befehl, antwortet befehl.ausfuehren mit „belegt“ (abbrechen nur mit
// laufendenAbbrechen); Esc oder ein neuer Befehl von ihm beenden einen Fernbefehl. Ein offener Fernbefehl gehört
// seiner Verbindung und endet mit ihr (fernClientsMelden).
//
// v2: ausgabe kurz/ids (kurzform.ts), die Auswahl nimmt Namen und Abfragen (TeilBezug), unbekannte Ids
// nennen die drei nächsten bzw. ihren neuen Namen (aliase.ts). befehlAusfuehrenFern ist die interne Ausführung – der
// Stapel ruft sie unter seiner schon gehaltenen Sperre; warteBisFrei wartet auf den Nutzer, pruefen ist ein Probelauf.

import { regionen, regionenAktuell } from "../app/regionen.ts";
import { kernBereit, stand, zustand } from "../app/zustand.ts";
import { Abbruch, abbrechen, aktiv, type Anforderung, anforderung, type Antwort, feldId, leistenZahlen, type LaufErgebnis, meldung, naechsteAnforderung, starten } from "../befehle/rahmen.ts";
import { alleBefehle, type Befehl, befehl, beschreibungIn } from "../befehle/register.ts";
import { inGefuehrt } from "../befehle/fassung.ts";
import { skriptAnmelden } from "../befehle/skript.ts";
import type { Ebene, Matrix4 } from "../kern2/protokoll.ts";
import { type Szene, type Teilauswahl, unterschied, type Zustand } from "../szene/szene.ts";
import { SPERRE_STATTDESSEN } from "../szene/sperre.ts";
import { anwenden, einheit, kreuz, laenge, mal, minus, punkt as skalar } from "../werkzeuge/mathe.ts";
import { aehnlicheIds, antwortenInId, type IdAufloesung, idAufloesen } from "./aliase.ts";
import { anforderungBild, antwortAuslegen, type Auslegung } from "./antwort.ts";
import type { BefehlKurz } from "./ergebnisse.ts";
import { bisNutzerFertig } from "./ereignisse.ts";
import { anforderungKurz, infoTexte, objekteKurz } from "./kurzform.ts";
import { probelauf } from "./marken.ts";
import { elementOrt, elementPruefen } from "./skizzen.ts";
import { auswahlBild, auswahlUebernehmen, befehlLaufBild, eindeutigeTeile, infoVon, kernNoetig, meldungAufnehmen, objektId, objektBild, refsAufloesen, regionBild, standPruefen, teileAufloesen } from "./methoden-szene.ts";
import { type AbbruchDurch, type AnforderungBild, type Ausgabe, type AuswahlVorgabe, type BefehlErgebnis, type BefehlLaufBild, type FernClientInfo, type FernFehlerCode, type LaufBild, type Params, type SkriptAntwort, type Vec3, VORGABEN } from "./protokoll.ts";
import { FernFehler, type FernKontext, fehlerBild, fernOffen, fernOffenBild, fernSteuert, type LiveKontext, methodeAnmelden } from "./verteiler.ts";
import { planBauen } from "./live-plan.ts";

// ── Zustand ──────────────────────────────────────────────────────────────────────────────────────────────

interface Offen {
  frage: Anforderung; // die Frage, auf die er wartet
  bis: number; // Ende der Frist (Date.now())
  uhr: ReturnType<typeof setTimeout>;
  abgelehnt?: { grund: string }; // Antwort passte nicht (Form) – steht im Bild der Frage, bis die nächste kommt
}

// Ein Fernbefehl vom Start bis zum Ende, über alle befehl.antworten hinweg
interface FernLauf {
  readonly b: Befehl;
  readonly client: FernClientInfo;
  readonly ende: Promise<LaufErgebnis>;
  readonly vorher: Zustand; // neu/geändert/entfernt zählen ab befehl.ausfuehren
  readonly meldungVorher: unknown;
  readonly auswahlSchritt: boolean; // die Auswahl-Vorgabe war ein eigener Verlaufsschritt (vor dem Start)
  verbraucht: number; // dem Befehl gegebene Antworten seit befehl.ausfuehren (auch abgelehnte)
  letzte: Anforderung | null; // zuletzt beantwortete Frage – Anker für naechsteAnforderung (folgt diesem Lauf)
  offen: Offen | null; // wartet auf befehl.antworten (kein Aufruf läuft)
  ergebnis: LaufErgebnis | null; // sobald er zu Ende ist
  still: boolean; // vom eigenen Client beendet oder Client weg: nichts nachzumelden
}

let lauf: FernLauf | null = null;
// Der offene (noch nicht beendete) Fernlauf eines Clients – als Kennung für den Rezept-Haken (ein anderes Objekt = ein
// anderer Lauf)
export const offenerLaufVon = (client: number): object | null => (lauf && !lauf.ergebnis && lauf.client.id === client ? lauf : null);
// Endet ein Lauf (fertig, Esc, Frist, Client weg …): für Aufräumen, das an ihm hängt (die Marke der Rezept-Prüfung)
export const laufEnde = (l: object): Promise<unknown> => (l as FernLauf).ende;
// Ein offener Fernbefehl endete, während er wartete (Esc, Frist, ein anderer Client): das nächste befehl.antworten
// seines Clients erfährt es einmal, statt nur „nichts offen“ zu hören
const nachzumelden = new Map<number, FernLauf>();

const DURCH_TEXT: Record<AbbruchDurch, string> = {
  client: "Verbindung bzw. Client",
  nutzer: "Nutzer (Esc)",
  neuer_befehl: "Der Nutzer hat einen anderen Befehl gestartet",
  zeitlimit: "Zeitlimit",
  ende: "Formwerk wird beendet",
  fern: "Fernsteuerung",
  frist: "Frist ohne befehl.antworten abgelaufen",
  live_stopp: "Der Nutzer hat Claude gestoppt",
};
const istDurch = (g: unknown): g is AbbruchDurch => typeof g === "string" && Object.hasOwn(DURCH_TEXT, g);
// Ohne bekannten Grund (Kern-Abbruch nach einem Neustart …) gilt der Nutzer als Auslöser (durch: „nutzer“)
const durchAus = (r: LaufErgebnis): AbbruchDurch => (r.status === "ueberholt" ? "neuer_befehl" : istDurch(r.grund) ? r.grund : "nutzer");

function anzeigen() {
  const s = lauf && !lauf.ergebnis ? lauf : null;
  fernSteuert.value = s && { befehl: s.b.id, client: s.client.name };
  fernOffen.value = s?.offen ? { befehl: s.b.id, client: s.client.name, bis: s.offen.bis } : null;
}

// Noch dieselbe offene Frage? k.ablehnen ersetzt sie durch eine Kopie mit derselben beantworten-Funktion.
function nochOffen(f: Anforderung): Anforderung | null {
  const jetzt = anforderung.peek();
  return jetzt && jetzt.beantworten === f.beantworten ? jetzt : null;
}

// Nur den eigenen, noch laufenden Fernbefehl abbrechen – nie einen, den der Nutzer inzwischen gestartet hat
function fernAbbrechen(s: FernLauf, grund: AbbruchDurch) {
  if (!s.ergebnis && aktiv.peek()?.quelle === "fern") abbrechen(grund);
}

// Ohne Schritte des Befehls: „nichts geändert“ – außer die Auswahl-Vorgabe war ein eigener Schritt (dann ist auch
// der Stand neu; die Fehler nennen ihn, siehe standDazu)
const nichts = (s: FernLauf) => (s.auswahlSchritt ? "nichts geändert außer der Auswahl (eigener Schritt, neuer stand)" : "nichts geändert");

// Hat der Befehl vor dem Abbruch schon etwas übernommen, darf weder die Meldung „nichts geändert“ sagen noch der
// Ausgang „abgebrochen“ (= sicher nichts übernommen): dann „unbekannt“ – der Client liest die Szene neu
async function abbrechenUndWarten(s: FernLauf, grund: AbbruchDurch = "fern"): Promise<{ folge: string; ausgang: "abgebrochen" | "unbekannt" }> {
  fernAbbrechen(s, grund);
  const r = await s.ende;
  return r.schritte?.length ? { folge: `übernommen blieb: ${r.schritte.join(", ")}`, ausgang: "unbekannt" } : { folge: nichts(s), ausgang: "abgebrochen" };
}

// Fehler eines Laufs nennen den Stand danach: wer den Aufruf korrigiert mit erwarteterStand wiederholt, braucht ihn,
// sobald die Auswahl-Vorgabe einen Schritt gesetzt hat – auch wenn der Befehl selbst nichts übernahm
const LAUF_FEHLER: ReadonlySet<FernFehlerCode> = new Set(["antworten_fehlen", "antwort_passt_nicht", "befehl_fehler", "abgebrochen", "zeitlimit"]);
function standDazu(e: unknown): unknown {
  if (!(e instanceof FernFehler) || !LAUF_FEHLER.has(e.kuerzel) || e.daten?.stand !== undefined) return e;
  return new FernFehler(e.kuerzel, e.message, { ...e.daten, stand: stand.peek() });
}

const bild = (s: FernLauf, f: Anforderung, abgelehnt?: { grund: string }): AnforderungBild => {
  const b = anforderungBild(f, s.b.id);
  return abgelehnt ? { ...b, abgelehnt } : b;
};
const laufBildVon = (a: { id: string; name: string; quelle: "nutzer" | "fern" }): BefehlLaufBild => ({ id: a.id, name: a.name, quelle: a.quelle });

const laufBild = (r: LaufErgebnis): LaufBild => ({
  status: r.status,
  schritte: [...(r.schritte ?? [])],
  ...(r.meldung !== undefined && { meldung: r.meldung }),
  ...(r.grund !== undefined && { grund: r.grund }),
  ...(r.code !== undefined && { code: r.code }),
  ...(r.abgelehnt && { abgelehnt: { grund: r.abgelehnt.grund } }),
});

// Wartet, bis kein Befehl mehr läuft (nach abbrechen: sein Aufräumen)
function bisFrei(signal: AbortSignal): Promise<void> {
  if (!aktiv.peek()) return Promise.resolve();
  return new Promise((erfuellen, verwerfen) => {
    let aus: (() => void) | null = null;
    const schluss = (f: () => void) => {
      signal.removeEventListener("abort", ab);
      queueMicrotask(() => aus?.());
      f();
    };
    const ab = () => schluss(() => verwerfen(signal.reason instanceof Abbruch ? signal.reason : new Abbruch("client")));
    signal.addEventListener("abort", ab, { once: true });
    aus = aktiv.subscribe((a) => {
      if (!a) schluss(erfuellen);
    });
  });
}

// Promise abwarten, aber beim Abbruch des Aufrufs nicht hängen bleiben
function mitSignal<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((erfuellen, verwerfen) => {
    const ab = () => verwerfen(signal.reason);
    signal.addEventListener("abort", ab, { once: true });
    p.then(
      (x) => (signal.removeEventListener("abort", ab), erfuellen(x)),
      (e) => (signal.removeEventListener("abort", ab), verwerfen(e)),
    );
  });
}

// ── Ein Aufruf: eigenes Zeitlimit und der Abbruch des Transports ($/abbrechen, Verbindung weg, sein Zeitlimit) ─

interface Aufruf {
  readonly signal: AbortSignal;
  readonly live?: LiveKontext; // Vorspiel und Zahlen-Tippen
  readonly zeitlimitMs?: number;
  eigeneFrist: boolean; // das zeitlimitMs aus den Params ist abgelaufen (nicht das des Transports)
  schluss(): void;
}

function aufrufBeginnen(kx: FernKontext, zeitlimitMs?: number): Aufruf {
  const c = new AbortController();
  const weiter = () => c.abort(kx.signal.reason instanceof Abbruch ? kx.signal.reason : new Abbruch(istDurch(kx.signal.reason) ? kx.signal.reason : "client"));
  let uhr: ReturnType<typeof setTimeout> | undefined;
  const a: Aufruf = {
    signal: c.signal,
    live: kx.live,
    zeitlimitMs,
    eigeneFrist: false,
    schluss() {
      clearTimeout(uhr);
      kx.signal.removeEventListener("abort", weiter);
    },
  };
  if (kx.signal.aborted) weiter();
  else kx.signal.addEventListener("abort", weiter, { once: true });
  if (zeitlimitMs !== undefined) {
    uhr = setTimeout(() => {
      if (c.signal.aborted) return; // der Abbruch des Transports kam zuerst – sein Grund gilt
      a.eigeneFrist = true;
      c.abort(new Abbruch("zeitlimit"));
    }, zeitlimitMs);
  }
  return a;
}

// ── Antworten vorbereiten ────────────────────────────────────────────────────────────────────────────────

const objektDa = (id: string) => zustand.peek().szene.objekte.has(id) || regionen.peek().some((r) => r.id === id);

// Objekt- oder Regions-Id, auf die eine Punkt-Antwort zeigt
function bezug(a: SkriptAntwort): string | undefined {
  if (typeof a === "string") {
    const t = a.trim();
    return t.startsWith("@") ? t.split("|")[1]?.trim() || undefined : undefined;
  }
  return typeof a === "object" && "punkt" in a ? a.objekt : undefined;
}

// Ein Objekt-Name im Punkt („@x,y,z|Platte|7“, {punkt, objekt: "Platte"}) wird zur Id, wenn er eindeutig ist –
// sonst bleibt die Antwort, wie sie ist, und die Auslegung meldet das unbekannte Objekt
function nameZuId(a: SkriptAntwort): SkriptAntwort {
  const ref = bezug(a);
  if (ref === undefined || objektDa(ref) || ref.startsWith("region:")) return a;
  const alle = [...zustand.peek().szene.objekte.values()];
  const treffer = alle.filter((o) => o.name === ref);
  const o = treffer.length === 1 ? treffer[0]! : undefined;
  if (!o) return a;
  if (typeof a === "string") {
    const [punkt, , ...rest] = a.trim().split("|");
    return [punkt, o.id, ...rest].join("|");
  }
  return typeof a === "object" && "punkt" in a ? { ...a, objekt: o.id } : a;
}

// So weit (Welt-mm) darf ein Skript-Punkt mit Flächen-Tag neben der Ebene der Fläche liegen (gerundete Koordinaten);
// er wird dann in sie gelegt. Wie die Bohrung mit Tag (bohrung-ort.ts AUF_EBENE_MIT_TAG).
const AUF_EBENE_MM = 0.05;

const richtung = (m: Matrix4, v: Vec3): Vec3 => minus(anwenden(m, v), anwenden(m, [0, 0, 0]));
// Ebene einer Fläche (Körper-lokal) in Welt: Ursprung abgebildet, Normale senkrecht auf zwei abgebildeten Richtungen
// IN der Ebene (stimmt auch bei ungleichmäßiger Skalierung), nach außen wie die lokale. null: entartete Platzierung.
function weltEbene(m: Matrix4, e: Ebene): { ursprung: Vec3; normale: Vec3 } | null {
  const n = einheit(e.normale);
  const t1 = einheit(minus(e.xRichtung, mal(n, skalar(e.xRichtung, n))));
  if (!(laenge(n) > 0.5 && laenge(t1) > 0.5)) return null;
  const w = kreuz(richtung(m, t1), richtung(m, kreuz(n, t1)));
  if (!(laenge(w) > 1e-12)) return null;
  const nw = einheit(w);
  return { ursprung: anwenden(m, e.ursprung), normale: skalar(nw, richtung(m, n)) < 0 ? mal(nw, -1) : nw };
}

const r6 = (v: number) => {
  const x = Math.round(v * 1e6) / 1e6;
  return Object.is(x, -0) ? 0 : x;
};
// Textzeilen: Dezimalkomma, nie Tausendertrenner („1092“, nicht „1.092“)
const mmText = (v: number) => String(Math.round(v * 1000) / 1000 + 0).replace(".", ",");

// Punkt auf einem Objekt mit Tag – wie ein Klick auf diese Fläche. Gibt es den Tag? (sonst zeichnete der Befehl still
// auf dem Bett) Liegt er in der Ebene einer ebenen Fläche? Sonst legten Rechteck & Co. ihre Skizzenebene parallel zur
// Fläche durch den falschen Punkt – eine Tasche von unten statt eines Aufsatzes, ohne Fehler. Fehlt die Normale,
// kommt sie aus der Fläche (Welt), wie ein Klick in der Ansicht sie mitbrächte.
// Ob er auch INNERHALB der Fläche liegt, prüft das bewusst nicht: teile.suchen nennt als Mitte den Schwerpunkt, und
// der liegt bei einer Fläche mit Loch daneben. Wo es darauf ankommt, prüft der Befehl selbst (Bohrung: messen).
async function rollenPunkt(a: SkriptAntwort, kx: FernKontext): Promise<SkriptAntwort> {
  if (typeof a !== "string" || !a.startsWith("@")) return a;
  const [ort, ref, rolle] = a.slice(1).split("|");
  // „@mitte|Skizze 1|5“ – Mitte von Linie/Bogen, Kreismitte bzw. der Punkt; „@zentrum|…|n“ Kreis-/Bogenmitte
  const sk = ref && rolle && /^[1-9]\d*$/.test(rolle) ? zustand.peek().szene.objekte.get(ref.trim()) : undefined;
  if (sk?.art === "skizze" && ort) {
    const p = elementOrt(sk, Number(rolle), ort.trim());
    if (p) return { punkt: p, objekt: sk.id, tag: Number(rolle) };
  }
  if (!ref || !rolle || /^[1-9]\d*$/.test(rolle)) return a;
  const id = objektId(ref);
  const tags = await teileAufloesen([{ objekt: id, rolle }], kx);
  const o = zustand.peek().szene.objekte.get(id);
  if (o?.art !== "koerper") return a;
  const info = await infoVon(o.handle);
  const p = ort === "mitte" || ort === "zentrum" ? undefined : ort.split(",").map(Number) as Vec3;
  const flaechen = info.flaechen.filter((f) => tags.some((t) => t.tag === f.tag));
  const f = p ? flaechen.sort((a,b) => laenge(minus(anwenden(o.platzierung,a.mitte),p)) - laenge(minus(anwenden(o.platzierung,b.mitte),p)))[0] : flaechen[0];
  if (!f) return a;
  return { punkt: p ?? anwenden(o.platzierung, f.mitte), objekt: id, tag: f.tag };
}

async function punktVervollstaendigen(a: Extract<Antwort, { art: "punkt" }>, signal: AbortSignal): Promise<Auslegung> {
  const p = a.punkt;
  const o = p.objekt !== undefined && p.tag !== undefined ? zustand.peek().szene.objekte.get(p.objekt) : undefined;
  if (o?.art === "skizze") {
    // „@x,y,z|skizze|n“ trifft Punkt bzw. Element n – gibt es die Nummer nicht, klickte der Befehl ins Leere
    try {
      elementPruefen(o, p.tag!, false);
    } catch (e) {
      return { ok: false, grund: (e as Error).message };
    }
    return { ok: true, antwort: a };
  }
  if (!o || !("handle" in o)) return { ok: true, antwort: a }; // Region, Objekt ohne Form oder ohne Tag: der Befehl entscheidet
  let info;
  try {
    info = await mitSignal(infoVon(o.handle), signal);
  } catch {
    return { ok: true, antwort: a }; // abgebrochen: das prüft der Aufrufer gleich danach
  }
  const flaeche = info.flaechen.find((x) => x.tag === p.tag);
  if (!flaeche && !info.kanten.some((x) => x.tag === p.tag)) return { ok: false, grund: `Tag ${p.tag} gibt es an „${o.name}“ (${o.id}) nicht – objekt.info oder teile.suchen zeigt die Tags` };
  const e = flaeche?.typ === "eben" && flaeche.ebene ? weltEbene(o.platzierung, flaeche.ebene) : null;
  if (!e) return { ok: true, antwort: a }; // Kante oder gekrümmte Fläche: der Befehl entscheidet
  const d = skalar(minus(p.p, e.ursprung), e.normale);
  const auf = d === 0 ? p.p : minus(p.p, mal(e.normale, d));
  if (!(Math.abs(d) <= AUF_EBENE_MM)) {
    return {
      ok: false,
      grund: `Punkt liegt nicht auf Fläche ${p.tag} von „${o.name}“ (${o.id}) – ${mmText(Math.abs(d))} mm neben ihrer Ebene; in der Ebene läge er bei @${auf.map(r6).join(",")} (teile.suchen nennt Mitte und Ebene der Fläche)`,
    };
  }
  return { ok: true, antwort: { art: "punkt", punkt: { ...p, p: auf, normale: p.normale ?? e.normale } } };
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────────────────────────────────

// `signal`: Abbruch des Aufrufs – dann die Regionen, die gerade da sind (der Befehl ist ohnehin schon zu Ende)
async function ergebnisBauen(s: FernLauf, status: "fertig" | "wartet", extra: { lauf?: LaufBild; anforderung?: AnforderungBild }, warnungen: string[], signal?: AbortSignal): Promise<BefehlErgebnis> {
  const z = zustand.peek();
  const standJetzt = stand.peek();
  const m = meldung.peek();
  const vorher = s.vorher.szene;
  const { neu, geaendert, entfernt } = unterschied(vorher, z.szene);
  // Regionen nur, wenn sich Kurven geändert haben – dann alle danach (Ids gelten bis zur nächsten Kurvenänderung)
  const kurve = (sz: Szene, id: string) => sz.objekte.get(id)?.art === "kurve" || sz.objekte.get(id)?.art === "skizze"; // Skizzen bilden Regionen mit
  const kurvenAnders = neu.some((id) => kurve(z.szene, id)) || geaendert.some((id) => kurve(z.szene, id) || kurve(vorher, id)) || entfernt.some((id) => kurve(vorher, id));
  const rs = kurvenAnders && kernBereit.peek() ? await (signal ? mitSignal(regionenAktuell(), signal) : regionenAktuell()).catch(() => regionen.peek()) : null;
  return {
    status,
    ...(s.ergebnis?.daten && { daten: s.ergebnis.daten }),
    befehl: s.b.id,
    ...extra,
    neu,
    geaendert,
    entfernt,
    objekte: [...neu, ...geaendert].map((id) => objektBild(z.szene.objekte.get(id)!)),
    ...(rs && { regionen: rs.map(regionBild) }),
    ...(m && m !== s.meldungVorher && { meldung: { text: m.text, art: m.art } }),
    verbraucht: s.verbraucht,
    warnungen,
    auswahl: auswahlBild(z.auswahl),
    stand: standJetzt,
  };
}

// Der Lauf ist zu Ende: Ergebnis oder der passende Fehler. Abgebrochen/Fehler ohne Schritte kommen als Fehler (es
// hat sich nichts geändert); mit Schritten als Ergebnis samt Warnung – die Schritte sind da.
async function abschluss(s: FernLauf, r: LaufErgebnis, warnungen: string[], gegeben: number, anzahl: number, signal?: AbortSignal): Promise<BefehlErgebnis> {
  s.ergebnis = r;
  const schritte = r.schritte ?? [];
  if (gegeben < anzahl) warnungen.push(`${anzahl - gegeben} Antwort(en) nicht gebraucht – „${s.b.name}“ war vorher zu Ende${schritte.length ? "; der Schritt bleibt (verlauf.rueckgaengig nimmt ihn zurück)" : ""}`);
  if (schritte.length === 0) {
    if (r.status === "abgebrochen" || r.status === "ueberholt") {
      const durch = durchAus(r);
      throw new FernFehler("abgebrochen", `„${s.b.name}“ abgebrochen (${DURCH_TEXT[durch]}) – ${nichts(s)}`, { durch, verbraucht: s.verbraucht, ausgang: "abgebrochen" });
    }
    if (r.status === "fehler") {
      const text = r.meldung ?? "Der Befehl ist gescheitert";
      if (r.code === "nicht_gebaut") throw new FernFehler("nicht_gebaut", text, { id: s.b.id });
      if (r.code === "unbekannt") throw new FernFehler("befehl_unbekannt", text, { id: s.b.id });
      if (r.code === "gesperrt") throw new FernFehler("verboten", text, { stattdessen: SPERRE_STATTDESSEN });
      throw new FernFehler("befehl_fehler", `${s.b.name}: ${text}`, { text, ...(r.code !== undefined && { kernCode: r.code }), ...(gegeben > 0 && { index: gegeben - 1 }) });
    }
    if (r.abgelehnt) {
      // Abgelehnt, und danach kam keine Frage mehr: lieber ein Fehler als ein still fehlendes Loch
      const grund = r.abgelehnt.grund;
      if (!s.letzte) throw new FernFehler("befehl_fehler", `${s.b.name}: ${grund}`, { text: grund });
      throw new FernFehler("antwort_passt_nicht", `Antwort ${Math.max(1, gegeben)} abgelehnt: ${grund} – „${s.b.name}“ hat nichts übernommen`, { index: Math.max(0, gegeben - 1), grund, art: "befehl", anforderung: bild(s, s.letzte, r.abgelehnt) });
    }
  } else {
    if (r.abgelehnt) warnungen.push(`Abgelehnt: ${r.abgelehnt.grund} – übernommen wurde trotzdem (${schritte.join(", ")})`);
    if (r.status !== "fertig") warnungen.push(`„${s.b.name}“ endete mit ${r.status}${r.meldung ? `: ${r.meldung}` : ""} – die übernommenen Schritte bleiben`);
  }
  return ergebnisBauen(s, "fertig", { lauf: laufBild(r) }, warnungen, signal);
}

// Offen lassen: die Frage bleibt stehen, befehl.antworten macht weiter. Nach der Frist bricht er von selbst ab.
async function offenHalten(s: FernLauf, f: Anforderung, fristMs: number, warnungen: string[], abgelehnt?: { grund: string }, signal?: AbortSignal): Promise<BefehlErgebnis> {
  if (s.ergebnis) return abschluss(s, s.ergebnis, warnungen, 0, 0); // eben zu Ende gegangen (Esc in dieser Lücke)
  const uhr = setTimeout(() => {
    if (lauf === s && s.offen?.uhr === uhr) fernAbbrechen(s, "frist");
  }, fristMs);
  s.offen = { frage: f, bis: Date.now() + fristMs, uhr, ...(abgelehnt && { abgelehnt }) };
  anzeigen();
  return ergebnisBauen(s, "wartet", { anforderung: bild(s, f, abgelehnt) }, warnungen, signal);
}

// ── Antworten geben ──────────────────────────────────────────────────────────────────────────────────────

// `start`: Aufruf von befehl.ausfuehren (nicht befehl.antworten) – dann gehört eine Ablehnung schon an der ersten Frage
// zur Vorauswahl (Bohrung: ein vorausgewählter Kreis taugt nicht als Lochort) und darf ebenso wenig still vergehen.
async function antwortenGeben(s: FernLauf, antworten: readonly SkriptAntwort[], offenLassen: boolean, fristMs: number, aufruf: Aufruf, erste: Promise<Anforderung | null>, start: boolean): Promise<BefehlErgebnis> {
  const warnungen: string[] = [];
  const verworfen = (ab: number, warum: string) => ab < antworten.length && warnungen.push(`${antworten.length - ab} weitere Antwort(en) verworfen – ${warum}`);
  let i = 0; // Antworten dieses Aufrufs, die der Befehl bekommen hat
  let f: Anforderung | null = null;
  try {
    f = await erste;
    if (start && f?.abgelehnt) {
      const grund = f.abgelehnt.grund;
      if (offenLassen) {
        verworfen(0, "die Vorauswahl wurde abgelehnt");
        return await offenHalten(s, f, fristMs, warnungen, undefined, aufruf.signal);
      }
      const { folge } = await abbrechenUndWarten(s);
      throw new FernFehler("befehl_fehler", `${s.b.name}: Vorauswahl abgelehnt – ${grund} – abgebrochen, ${folge}`, { text: `Vorauswahl abgelehnt: ${grund}` });
    }
    while (f) {
      // Lehnte der Befehl die letzte Antwort ab (k.ablehnen)? Dann kommt die Frage mit Grund wieder.
      if (i > 0 && f.abgelehnt) {
        const grund = f.abgelehnt.grund;
        if (offenLassen) {
          verworfen(i, `Antwort ${i} wurde abgelehnt`);
          return await offenHalten(s, f, fristMs, warnungen, undefined, aufruf.signal);
        }
        const anf = bild(s, f);
        const { folge } = await abbrechenUndWarten(s);
        throw new FernFehler("antwort_passt_nicht", `Antwort ${i} abgelehnt: ${grund} – „${s.b.name}“ abgebrochen, ${folge}`, { index: i - 1, grund, art: "befehl", anforderung: anf });
      }
      if (i >= antworten.length) {
        if (offenLassen) return await offenHalten(s, f, fristMs, warnungen, undefined, aufruf.signal);
        const anf = bild(s, f);
        const { folge } = await abbrechenUndWarten(s);
        throw new FernFehler("antworten_fehlen", `Antworten fehlen: „${s.b.name}“ wartet auf „${f.hinweis}“ – abgebrochen, ${folge}`, { verbraucht: s.verbraucht, anforderung: anf });
      }
      const roh = await rollenPunkt(nameZuId(antworten[i]!), { methode: "befehl.ausfuehren", signal: aufruf.signal, client: s.client, zeitlimitMs: 0 });
      const id = bezug(roh);
      if (id?.startsWith("region:") && !objektDa(id) && kernBereit.peek()) await mitSignal(regionenAktuell(), aufruf.signal); // eben erst entstandene Kurve
      let x = antwortAuslegen(roh, f, { objektDa });
      if (x.ok && x.antwort.art === "punkt") x = await punktVervollstaendigen(x.antwort, aufruf.signal);
      // Nach dem Warten: abgebrochen (Zeitlimit, Esc des Transports …)? Dann zählt das, nicht das Prüfergebnis
      aufruf.signal.throwIfAborted();
      // Lehnte der Befehl in der Lücke ab (k.ablehnen auf der offenen Frage)? Dann erst das, statt weiter zu antworten
      const inzwischen = nochOffen(f);
      if (inzwischen && inzwischen !== f && inzwischen.abgelehnt) {
        f = inzwischen;
        if (i > 0) continue;
      }
      if (!x.ok) {
        if (offenLassen) {
          verworfen(i + 1, `Antwort ${i + 1} passte nicht`);
          return await offenHalten(s, f, fristMs, warnungen, { grund: `Antwort ${i + 1}: ${x.grund}` }, aufruf.signal);
        }
        const anf = bild(s, f);
        const { folge } = await abbrechenUndWarten(s);
        throw new FernFehler("antwort_passt_nicht", `Antwort ${i + 1} passt nicht: ${x.grund} – „${s.b.name}“ abgebrochen, ${folge}`, { index: i, grund: x.grund, art: "form", anforderung: anf });
      }
      // die Zahlen erscheinen erst Zeichen für Zeichen in den Feldern, dann gehen sie an den Befehl
      if (aufruf.live) await antwortTippen(aufruf.live, f, x.antwort);
      // Noch dieselbe Frage? (Esc in der Lücke)
      const jetzt = nochOffen(f);
      if (!jetzt) {
        f = await naechsteAnforderung(f, undefined, aufruf.signal);
        continue;
      }
      // Vorschau wie beim Tippen: der Befehl rechnet schon, und Vorschau.passtZu spart die Rechnung beim Übernehmen
      if (x.antwort.art === "werte") jetzt.beiEingabe?.(x.antwort.werte);
      s.letzte = jetzt;
      s.verbraucht++;
      i++;
      jetzt.beantworten(x.antwort);
      f = await naechsteAnforderung(jetzt, undefined, aufruf.signal);
    }
    return await abschluss(s, await s.ende, warnungen, i, antworten.length, aufruf.signal);
  } catch (e) {
    if (!(aufruf.signal.aborted && e instanceof Abbruch)) {
      // Die Fehler oben räumen vor dem Werfen auf – der Lauf ist dann zu Ende. Unerwartetes, solange er noch läuft
      // (eine Vorschau wirft in beiEingabe, die Regionen scheitern …), darf ihn nicht ohne Frist offen hängen lassen:
      // der Tastatur des Nutzers nur Esc, alle anderen Clients „belegt“, befehl.antworten fände ihn nicht
      if (s.ergebnis) throw e;
      if (s.offen) clearTimeout(s.offen.uhr);
      s.offen = null;
      const { folge, ausgang } = await abbrechenUndWarten(s, "fern");
      if (e instanceof FernFehler) throw new FernFehler(e.kuerzel, `${e.message} – „${s.b.name}“ abgebrochen, ${folge}`, e.daten);
      const fb = fehlerBild(e);
      if (fb.kuerzel === "abgebrochen") throw new FernFehler("abgebrochen", `${fb.text} – „${s.b.name}“ abgebrochen, ${folge}`, { ...fb.daten, verbraucht: s.verbraucht, ausgang });
      const kernCode = fb.daten?.kernCode;
      // index: die Antwort, bei der es geschah
      throw new FernFehler("befehl_fehler", `${s.b.name}: ${fb.text} – abgebrochen, ${folge}`, { text: fb.text, ...(typeof kernCode === "string" && { kernCode }), ...(i < antworten.length && { index: i }) });
    }
    // Der Aufruf wurde abgebrochen (eigenes Zeitlimit, $/abbrechen, Verbindung weg, Zeitlimit des Transports):
    // den Befehl sauber beenden – Vorschau-Handles frei, nichts übernommen
    const grund: AbbruchDurch = istDurch(e.grund) ? e.grund : "client";
    const offen = f && nochOffen(f);
    const anf = offen ? bild(s, offen) : undefined;
    const { folge, ausgang } = await abbrechenUndWarten(s, grund);
    if (aufruf.eigeneFrist) {
      throw new FernFehler("zeitlimit", `Zeitlimit ${aufruf.zeitlimitMs} ms überschritten – „${s.b.name}“ abgebrochen, ${folge}`, { ms: aufruf.zeitlimitMs, ...(anf && { anforderung: anf }), verbraucht: s.verbraucht, ausgang });
    }
    throw new FernFehler("abgebrochen", `Aufruf abgebrochen (${DURCH_TEXT[grund]}) – „${s.b.name}“ abgebrochen, ${folge}`, { durch: grund, verbraucht: s.verbraucht, ausgang });
  }
}

// Live-Modus: Zahlen bzw. Feldwerte im Vorspiel tippen (höchstens 2 Felder; der Rest wird sofort gesetzt)
const zahlAlsText = (v: number) => String(Math.round(v * 1e6) / 1e6).replace(".", ",");
async function antwortTippen(live: LiveKontext, f: Anforderung, a: Antwort): Promise<void> {
  if (a.art === "werte") {
    const felder = leistenZahlen(f).slice(0, a.werte.length);
    if (felder.length) await live.tippen(felder.map((x) => ({ id: feldId(x), name: x.name })), a.werte.map(zahlAlsText));
  } else if (a.art === "feld" && (typeof a.wert === "number" || typeof a.wert === "string")) {
    await live.tippen([{ id: a.feld }], [typeof a.wert === "number" ? zahlAlsText(a.wert) : a.wert]);
  }
}

// ── Vorbedingungen ───────────────────────────────────────────────────────────────────────────────────────

// Läuft ein Befehl? Ein Fernbefehl → belegt. Einer des Nutzers → belegt, außer auf ausdrücklichen Wunsch abbrechen.
async function platzMachen(abbrechenErlaubt: boolean, kx: FernKontext): Promise<void> {
  const a = aktiv.peek();
  if (!a) return;
  if (a.quelle === "fern") {
    const wer = lauf && !lauf.ergebnis ? lauf.client : null;
    const eigener = wer?.id === kx.client.id;
    throw new FernFehler("belegt", `Ein Fernbefehl ist offen: „${a.name}“${wer ? ` (${wer.name})` : ""}`, {
      befehl: laufBildVon(a),
      ...(wer && { client: wer.name }),
      hinweis: eigener ? "Erst befehl.antworten oder befehl.abbrechen" : "Ein anderer Client bedient gerade einen Befehl – warten und erneut versuchen",
    });
  }
  if (!abbrechenErlaubt) {
    throw new FernFehler("belegt", `„${a.name}“ läuft gerade – der Nutzer bedient ihn`, {
      befehl: laufBildVon(a),
      hinweis: "Warten, bis der Nutzer fertig ist (status zeigt befehl) – laufendenAbbrechen: true nur auf seinen ausdrücklichen Wunsch",
    });
  }
  abbrechen("fern");
  await bisFrei(kx.signal);
}

// Auswahl-Vorgabe → Ids und einzelne Teile: Namen, Tags und Abfragen aufgelöst und geprüft
async function auswahlAufloesen(a: AuswahlVorgabe, kx: FernKontext): Promise<{ objekte: string[]; teile: Teilauswahl[] }> {
  const objekte = await refsAufloesen(a.objekte ?? []);
  const teile = await teileAufloesen(a.teile ?? [], kx);
  return { objekte: [...new Set(objekte)], teile: eindeutigeTeile(teile) };
}

// befehl_unbekannt mit dem, was weiterhilft: Antworten in der Id, neuer Name, entfallen, die drei nächsten Ids
function befehlUnbekannt(id: string, a: Exclude<IdAufloesung, { ok: true }>): FernFehler {
  const kandidaten = alleBefehle().filter((b) => b.ausfuehren || b.direkt);
  if (antwortenInId(id)) {
    const [kopf = "", ...rest] = id.trim().split(/\s+/);
    const ids = befehl(kopf) ? [kopf] : aehnlicheIds(kopf, kandidaten);
    return new FernFehler("befehl_unbekannt", `„${id}“ ist keine Befehls-Id – Antworten gehören in antworten: id „${ids[0] ?? kopf}“, antworten ${JSON.stringify(rest.length ? [rest.join(" ")] : [])}`, {
      id,
      aehnlich: ids,
      antwortenInId: true,
    });
  }
  if (a.heisstJetzt) return new FernFehler("befehl_unbekannt", `„${id}“ heißt jetzt „${a.heisstJetzt}“ – gibt es in dieser Formwerk-Version aber noch nicht`, { id, heisstJetzt: a.heisstJetzt });
  if (a.entfaellt) return new FernFehler("befehl_unbekannt", `„${id}“ ${a.entfaellt}`, { id, entfaellt: a.entfaellt });
  const aehnlich = aehnlicheIds(id, kandidaten);
  return new FernFehler("befehl_unbekannt", `Befehl „${id}“ gibt es nicht${aehnlich.length ? ` – meintest du ${aehnlich.join(", ")}?` : " – befehle.liste zeigt die Ids"}`, { id, aehnlich });
}

// ── Ausgabe ──────────────────────────────────────────────────────────────────────────────────────────────

// Kurz: neue/geänderte Objekte mit Hülle und Volumen, die offene Frage nur zum Antworten, Infozeilen der
// letzten Frage; ids: nur Ids. voll (Standard der Methode): BefehlErgebnis wie bisher.
export async function befehlAusgabe(r: BefehlErgebnis, ausgabe: Ausgabe | undefined, letzte: Anforderung | null): Promise<BefehlErgebnis | BefehlKurz> {
  if (ausgabe === undefined || ausgabe === "voll") return r;
  const szene = zustand.peek().szene;
  const objekte = (ids: string[]) => ids.map((id) => szene.objekte.get(id)).filter((o) => o !== undefined);
  const k: BefehlKurz = {
    ok: true,
    befehl: r.befehl,
    status: r.status,
    ...(r.lauf?.schritte.length && { schritt: r.lauf.schritte.join(", ") }),
    stand: r.stand,
    neu: ausgabe === "ids" ? [...r.neu] : await objekteKurz(objekte(r.neu)),
    geaendert: ausgabe === "ids" ? [...r.geaendert] : await objekteKurz(objekte(r.geaendert)),
    entfernt: [...r.entfernt],
  };
  if (r.regionen?.length && ausgabe === "kurz") k.regionen = r.regionen.map((x) => ({ id: x.id, kurven: [...x.kurven] }));
  if (r.anforderung) k.anforderung = anforderungKurz(r.anforderung);
  if (r.daten) k.daten = r.daten;
  if (r.aliase) k.aliase = r.aliase;
  if (r.meldung) k.meldung = r.meldung.text;
  const info = r.status === "fertig" && letzte?.info !== undefined ? infoTexte(letzte.info) : [];
  if (info.length && ausgabe === "kurz") k.info = info;
  if (r.warnungen.length) k.warnungen = [...r.warnungen];
  return k;
}

// ── Methoden ─────────────────────────────────────────────────────────────────────────────────────────────

function laufBeobachten(s: FernLauf) {
  void s.ende.then((r) => {
    s.ergebnis = r;
    const offen = s.offen;
    if (offen) {
      // Endete, während er auf befehl.antworten wartete (Esc, neuer Befehl, Frist, ein anderer Client)
      clearTimeout(offen.uhr);
      s.offen = null;
      if (!s.still) nachzumelden.set(s.client.id, s);
      meldungAufnehmen("info", "fern", `Fernbefehl „${s.b.name}“ von ${s.client.name} beendet: ${r.status === "fertig" ? "fertig" : DURCH_TEXT[durchAus(r)]}`);
    }
    if (lauf === s) lauf = null;
    anzeigen();
  });
}

// befehl.ausfuehren ohne Verteiler (der Stapel ruft es unter seiner Sperre): Befehl starten, Antworten geben,
// Ergebnis bzw. Fehler wie die Methode
// Rezept-Teile direkt bearbeiten fragt – wer das Teil flach machen würde, braucht rezept: uebernehmen | loesen.
// Der Haken (fern/methoden-rezept.ts) umschließt den Lauf; ohne Rezepte in der Szene kostet er nichts. Eingehängt statt
// importiert: das Rezept-Modul braucht den Stapel, und der braucht diese Datei.
export type BefehlLauf = (p: Params<"befehl.ausfuehren">, kx: FernKontext) => Promise<BefehlErgebnis>;
export const rezeptBefehlHaken: { f: ((p: Params<"befehl.ausfuehren">, kx: FernKontext, lauf: BefehlLauf) => Promise<BefehlErgebnis>) | null } = { f: null };

// Dasselbe für befehl.antworten: ein offener Lauf kann ein Rezept-Teil erst mit einer späteren Antwort anfassen
export const rezeptAntwortenHaken: { f: ((p: Params<"befehl.antworten">, kx: FernKontext, lauf: (p: Params<"befehl.antworten">, kx: FernKontext) => Promise<BefehlErgebnis>) => Promise<BefehlErgebnis>) | null } = { f: null };

export async function befehlAusfuehrenFern(p: Params<"befehl.ausfuehren">, kx: FernKontext): Promise<BefehlErgebnis> {
  return rezeptBefehlHaken.f ? rezeptBefehlHaken.f(p, kx, befehlAusfuehrenKern) : befehlAusfuehrenKern(p, kx);
}

async function befehlAusfuehrenKern(p: Params<"befehl.ausfuehren">, kx: FernKontext): Promise<BefehlErgebnis> {
  if (p.pruefen === true) return probelauf(kx, () => befehlAusfuehrenFern({ ...p, pruefen: undefined }, kx));
  // Umbenannte Ids laufen eine Version lang weiter (Alias-Tabelle) – mit Warnung im Ergebnis
  const aufgeloest = idAufloesen(p.id, (id) => befehl(id) !== undefined);
  if (!aufgeloest.ok) throw befehlUnbekannt(p.id, aufgeloest);
  const b = befehl(aufgeloest.id)!;
  // Interne Befehle (Ziehen mit der Maus …) startet nur die Oberfläche – befehle.liste zeigt sie nicht
  if (b.intern) throw new FernFehler("verboten", `„${b.name}“ ist ein interner Befehl der Oberfläche und geht nicht über befehl.ausfuehren`, {});
  if (b.skript?.fern === false) {
    const statt = b.skript.stattdessen;
    throw new FernFehler("verboten", `„${b.name}“ geht nicht über befehl.ausfuehren${statt ? ` – stattdessen ${statt}` : ""}`, { ...(statt && { stattdessen: statt }) });
  }
  if (!b.ausfuehren && !b.direkt) throw new FernFehler("nicht_gebaut", `„${b.name}“ kommt in einem späteren Schritt`, { id: b.id });
  const roh = { ...p, id: b.id };
  p = await parameterAufloesen(roh, kx);
  standPruefen(p.erwarteterStand);
  // läuft ein Befehl des Nutzers, so lange auf ihn warten – danach erst belegt
  if (p.warteBisFrei) await bisNutzerFertig(p.warteBisFrei, kx.signal);
  const abbrechenErlaubt = p.laufendenAbbrechen === true;
  await platzMachen(abbrechenErlaubt, kx);
  await kernNoetig(kx);
  let vorgabe = p.auswahl ? await auswahlAufloesen(p.auswahl, kx) : null;
  // Werkzeug zeigen (Knopf oder Suche), Picks, Leuchten – bevor der Befehl startet. Ein Eingriff des Nutzers hält hier an.
  const standVorspiel = stand.peek();
  // die Live-Leiste zeigt die Beschreibung im Fenster des Nutzers: in „Geführt“ in Alltagssprache (befehle/alltag.ts)
  if (kx.live) await kx.live.vorspiel(await planBauen({ befehl: b.id, name: b.name, beschreibung: inGefuehrt() ? beschreibungIn(b, "gefuehrt") : b.beschreibung, parameter: p.parameter, antworten: p.antworten, auswahl: vorgabe ?? zustand.peek().auswahl, tippt: (p.antworten?.length ?? 0) > 0 }));
  // Der Nutzer hat an der Pause gearbeitet: Auswahl, Welt-Punkte und Parameter neu beziehen (Tags gelten nur bis zur nächsten
  // Änderung) – scheitert das, nennt der Fehler seine Arbeit (live.ts)
  if (kx.live && stand.peek() !== standVorspiel) {
    p = await parameterAufloesen(roh, kx);
    vorgabe = p.auswahl ? await auswahlAufloesen(p.auswahl, kx) : null;
  }
  // Während des Wartens (Kern, Prüfen) kann der Nutzer etwas begonnen haben – ab hier synchron bis zum Start
  await platzMachen(abbrechenErlaubt, kx);
  if (kx.signal.aborted) throw kx.signal.reason instanceof Abbruch ? kx.signal.reason : new Abbruch("client");
  // … oder die Szene geändert (Rückgängig-Knopf, Gizmo, Outliner – ohne laufenden Befehl greift kein Wächter):
  // der optimistische Stand gilt für den Start, nicht nur für die Ankunft des Aufrufs
  standPruefen(p.erwarteterStand);
  let auswahlSchritt = false;
  if (vorgabe) {
    const standVorher = stand.peek();
    auswahlUebernehmen(vorgabe, kx);
    auswahlSchritt = stand.peek() !== standVorher;
  }
  const aufruf = aufrufBeginnen(kx, p.zeitlimitMs);
  try {
    const vorher = zustand.peek();
    const meldungVorher = meldung.peek();
    const ende = starten(b.id, { quelle: "fern", parameter: p.parameter, vorgaben: p.vorgaben ?? "standard", name: p.name ?? p.als?.slice(1) }).catch((e: unknown): LaufErgebnis => ({ status: "fehler", meldung: e instanceof Error ? e.message : String(e), schritte: [] }));
    // Gleich nach starten (synchron): ohne Anker folgt naechsteAnforderung dem jüngsten Start – das ist dieser
    const erste = naechsteAnforderung(undefined, undefined, aufruf.signal);
    const s: FernLauf = { b, client: kx.client, ende, vorher, meldungVorher, auswahlSchritt, verbraucht: 0, letzte: null, offen: null, ergebnis: null, still: false };
    lauf = s;
    nachzumelden.delete(kx.client.id);
    laufBeobachten(s);
    anzeigen();
    const r = await antwortenGeben(s, p.antworten ?? [], p.offenLassen === true, p.fristMs ?? VORGABEN.offenFristMs, aufruf, erste, true);
    if (p.als && p.pruefen !== true && (r.neu[0] ?? r.geaendert[0])) r.aliase = { [p.als]: (r.neu[0] ?? r.geaendert[0])! };
    if (aufgeloest.warnung) r.warnungen.unshift(aufgeloest.warnung);
    return (await befehlAusgabe(r, p.ausgabe, s.letzte)) as BefehlErgebnis;
  } catch (e) {
    throw standDazu(e);
  } finally {
    aufruf.schluss();
  }
}

async function befehlAntwortenKern(p: Params<"befehl.antworten">, kx: FernKontext): Promise<BefehlErgebnis> {
  const s = lauf;
  if (!s || s.ergebnis || s.client.id !== kx.client.id || !s.offen) {
    const alt = nachzumelden.get(kx.client.id);
    if (alt?.ergebnis) {
      nachzumelden.delete(kx.client.id);
      // einmal: wie und warum er endete
      const r = await abschluss(alt, alt.ergebnis, [], 0, p.antworten.length).catch((e: unknown) => Promise.reject(standDazu(e)));
      return (await befehlAusgabe(r, p.ausgabe, alt.letzte)) as BefehlErgebnis;
    }
    const fremd = s && !s.ergebnis && s.offen && s.client.id !== kx.client.id ? ` – der offene („${s.b.name}“) gehört ${s.client.name}` : "";
    throw new FernFehler("nicht_gefunden", `Kein offener Fernbefehl dieser Verbindung${fremd} – befehl.ausfuehren mit offenLassen: true lässt einen offen`, { was: "befehl" });
  }
  const offen = s.offen;
  clearTimeout(offen.uhr);
  s.offen = null;
  anzeigen();
  const aufruf = aufrufBeginnen(kx, p.zeitlimitMs);
  try {
    const f = nochOffen(offen.frage);
    // Die Frage ist weg: der Lauf endet gerade – naechsteAnforderung liefert dann null (oder was er noch fragt)
    const erste = f ? Promise.resolve(f) : naechsteAnforderung(offen.frage, undefined, aufruf.signal);
    const r = await antwortenGeben(s, p.antworten, p.offenLassen === true, p.fristMs ?? VORGABEN.offenFristMs, aufruf, erste, false);
    return (await befehlAusgabe(r, p.ausgabe, s.letzte)) as BefehlErgebnis;
  } catch (e) {
    throw standDazu(e);
  } finally {
    aufruf.schluss();
  }
}

let angemeldet = false;
export function methodenBefehlAnmelden(): void {
  if (angemeldet) return;
  angemeldet = true;
  skriptAnmelden();
  parameterAnmelden();

  methodeAnmelden("befehl.ausfuehren", befehlAusfuehrenFern);

  methodeAnmelden("befehl.antworten", (p, kx) => (rezeptAntwortenHaken.f ? rezeptAntwortenHaken.f(p, kx, befehlAntwortenKern) : befehlAntwortenKern(p, kx)));

  methodeAnmelden("befehl.anforderung", () => {
    const a = aktiv.peek();
    const f = anforderung.peek();
    let b = f && a ? anforderungBild(f, a.id) : null;
    const o = lauf?.offen;
    // Passte die letzte Antwort nicht (Form), steht der Grund an der offenen Frage, bis die nächste kommt
    if (b && f && o?.abgelehnt && !b.abgelehnt && nochOffen(o.frage) === f) b = { ...b, abgelehnt: o.abgelehnt };
    return { befehl: befehlLaufBild(), anforderung: b, fernOffen: fernOffenBild() };
  });

  // Frei (an der Schlange vorbei): beendet auch einen Fernbefehl, dessen Aufruf gerade läuft. Nie einen des Nutzers.
  methodeAnmelden("befehl.abbrechen", async (_p, kx) => {
    const a = befehlLaufBild();
    if (!a || a.quelle !== "fern") return { abgebrochen: false, befehl: a };
    const s = lauf && !lauf.ergebnis ? lauf : null;
    if (s && s.client.id === kx.client.id) s.still = true; // er weiß es ja
    abbrechen("fern");
    if (s) await mitSignal(s.ende, kx.signal);
    return { abgebrochen: true, befehl: a };
  });
}

// Der Kleber meldet die verbundenen Clients: wessen Verbindung fehlt, dessen Fernbefehl endet mit ihr (offen oder
// laufend). Verbindungs-Ids kommen nie zweimal vor, und der Port liefert der Reihe nach – eine Meldung, die nach
// dem Start eines Fernbefehls ankommt, ist jünger als seine Verbindung. Darum gegen jede Meldung prüfen, nicht nur
// gegen die Änderung zur vorigen: eine Verbindung, die zwischen zwei Meldungen kam und ging, fehlt sonst nie.
export function fernClientsMelden(clients: readonly { id: number }[]): void {
  const da = new Set(clients.map((c) => c.id));
  for (const id of [...nachzumelden.keys()]) if (!da.has(id)) nachzumelden.delete(id);
  const s = lauf;
  if (s && !s.ergebnis && !da.has(s.client.id)) {
    s.still = true; // niemand mehr da, dem es zu melden wäre
    fernAbbrechen(s, "client");
  }
}
