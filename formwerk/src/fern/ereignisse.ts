// Ereignisse der Oberfläche für die Fernsteuerung (F12 B1/B5). DOM-frei wie methoden-szene.ts.
// - Ringpuffer der letzten RING Zustände (Stand → Identität je Objekt): szene.lesen {seit} nennt, was sich seitdem
//   geändert hat und wer es war – so sieht ein Agent, was Louis inzwischen getan hat. Gemerkt wird je Objekt nur
//   eine Nummer für seine Identität (Objekte sind unveränderlich), nie die Objekte selbst: der Puffer hält keine
//   Netze oder Szenen fest, die der Verlauf längst losgelassen hat.
// - Ereignisliste (Stand, Befehl, Meldung, Projekt; Live folgt mit E) mit fortlaufender Nummer: ereignisse.warten
//   hält einen Aufruf, bis ein passendes Ereignis kommt (Long-Poll) – lesend, frei, ohne Polling.
// - Fortschritt: Teilbereiche für die Schritte eines Stapels (teilFortschritt; monoton macht ihn der Verteiler).

import { effect } from "@preact/signals";
import { gespeicherterZustand, projektName, projektPfad } from "../app/projekt.ts";
import { beiSchritt, type SchrittEreignis, stand, zustand } from "../app/zustand.ts";
import { aktiv } from "../befehle/rahmen.ts";
import type { SzObjekt, Szene } from "../szene/szene.ts";
import { type EreignisArt, type EreignisBild, type FernQuelle, PARAM_GRENZEN, type Params, VORGABEN } from "./protokoll.ts";
import type { FernKontext } from "./verteiler.ts";

const RING = 64; // Zustände für szene.lesen {seit}
const EREIGNISSE_MAX = 500;

// ── Identität der Objekte ────────────────────────────────────────────────────────────────────────────────

const nummern = new WeakMap<object, number>();
let nummer = 0;
const kennung = (o: object): number => {
  let n = nummern.get(o);
  if (n === undefined) nummern.set(o, (n = ++nummer));
  return n;
};

interface RingEintrag {
  stand: number;
  objekte: Map<string, number>; // Id → Identität
  name: string;
  quelle: FernQuelle;
  client?: string;
}
const ring: RingEintrag[] = [];

function aufnehmen(st: number, szene: Szene, e: { name: string; quelle: FernQuelle; client?: string }) {
  ring.push({ stand: st, objekte: new Map([...szene.objekte].map(([id, o]) => [id, kennung(o)])), name: e.name, quelle: e.quelle, ...(e.client !== undefined && { client: e.client }) });
  if (ring.length > RING) ring.shift();
}

export interface Delta {
  neu: SzObjekt[];
  geaendert: SzObjekt[];
  entfernt: string[];
  schritte: { stand: number; name: string; quelle: FernQuelle; client?: string }[];
}

// Was hat sich seit `seit` geändert? null: seit ist zu alt (nicht mehr im Puffer) oder unbekannt
export function deltaSeit(seit: number): Delta | null {
  const jetzt = stand.peek();
  const szene = zustand.peek().szene;
  if (seit === jetzt) return { neu: [], geaendert: [], entfernt: [], schritte: [] };
  const basis = ring.find((r) => r.stand === seit);
  if (!basis || seit > jetzt) return null;
  const neu: SzObjekt[] = [];
  const geaendert: SzObjekt[] = [];
  for (const [id, o] of szene.objekte) {
    const n = basis.objekte.get(id);
    if (n === undefined) neu.push(o);
    else if (n !== kennung(o)) geaendert.push(o);
  }
  const entfernt = [...basis.objekte.keys()].filter((id) => !szene.objekte.has(id));
  const schritte = ring.filter((r) => r.stand > seit && r.stand <= jetzt).map((r) => ({ stand: r.stand, name: r.name, quelle: r.quelle, ...(r.client !== undefined && { client: r.client }) }));
  return { neu, geaendert, entfernt, schritte };
}

// ── Ereignisse ───────────────────────────────────────────────────────────────────────────────────────────

const liste: EreignisBild[] = [];
// Wie meldungNr (methoden-szene.ts) ab der Ladezeit: nach einem Neuladen liegen neue Nummern über jedem alten seit
let letzteNr = Date.now();
const wartende = new Set<() => void>();

export function ereignisMelden(art: EreignisArt, wer: EreignisBild["wer"], text?: string, extra: { stand?: number; client?: string } = {}): void {
  liste.push({ nr: ++letzteNr, art, zeit: new Date().toISOString(), wer, ...(extra.client !== undefined && { client: extra.client }), ...(text !== undefined && { text: String(text).slice(0, 300) }), ...(extra.stand !== undefined && { stand: extra.stand }) });
  if (liste.length > EREIGNISSE_MAX) liste.shift();
  for (const w of [...wartende]) w();
}
export const letztesEreignis = (): number => letzteNr;

const SCHRITT_TEXT: Record<SchrittEreignis["art"], (name: string) => string> = {
  schritt: (n) => n,
  rueckgaengig: (n) => `Rückgängig: ${n}`,
  wiederholen: (n) => `Wiederholen: ${n}`,
  laden: () => "Projekt geladen",
  zuruecksetzen: (n) => `Zurückgesetzt: ${n}`,
};

let gestartet = false;
// Einmal (methodenSzeneAnmelden): Schritte in Ringpuffer und Ereignisse, Befehls-Start/-Ende, Speichern
export function ereignisseStarten(): void {
  if (gestartet) return;
  gestartet = true;
  aufnehmen(stand.peek(), zustand.peek().szene, { name: "Start", quelle: "nutzer" });
  beiSchritt((e) => {
    const name = SCHRITT_TEXT[e.art](e.name);
    aufnehmen(e.stand, e.zustand.szene, { name, quelle: e.quelle, ...(e.client !== undefined && { client: e.client }) });
    ereignisMelden("stand", e.quelle, name, { stand: e.stand, ...(e.client !== undefined && { client: e.client }) });
    if (e.art === "laden") ereignisMelden("projekt", e.quelle, "Projekt geladen", { stand: e.stand });
  });
  let vorher: { id: string; name: string; quelle: FernQuelle } | null = null;
  effect(() => {
    const a = aktiv.value;
    if (vorher && vorher !== a) ereignisMelden("befehl", vorher.quelle, `Ende: ${vorher.name}`);
    if (a && a !== vorher) ereignisMelden("befehl", a.quelle, `Start: ${a.name}`);
    vorher = a;
  });
  let erst = true;
  effect(() => {
    const g = gespeicherterZustand.value;
    if (erst) return void (erst = false);
    if (g) ereignisMelden("projekt", "app", `„${projektName.peek()}“${projektPfad.peek() ? ` gespeichert/geöffnet (${projektPfad.peek()})` : " neu"}`);
  });
}

// ereignisse.warten: sofort, wenn schon passende da sind; sonst bis eins kommt, maxMs um ist oder der Aufruf endet
export async function ereignisseWarten(p: Params<"ereignisse.warten">, signal: AbortSignal): Promise<{ ereignisse: EreignisBild[]; letzte: number; stand: number; mehr?: true }> {
  const seit = p.seit ?? letzteNr;
  const arten = p.arten && new Set<string>(p.arten);
  const passend = () => liste.filter((e) => e.nr > seit && (!arten || arten.has(e.art)));
  const maxMs = Math.min(p.maxMs ?? VORGABEN.wartenMs, PARAM_GRENZEN.wartenMaxMs);
  if (!passend().length && maxMs > 0 && !signal.aborted) {
    await new Promise<void>((fertig) => {
      const ende = () => {
        clearTimeout(uhr);
        wartende.delete(pruefen);
        signal.removeEventListener("abort", ende);
        fertig();
      };
      const pruefen = () => void (passend().length && ende());
      const uhr = setTimeout(ende, maxMs);
      wartende.add(pruefen);
      signal.addEventListener("abort", ende, { once: true });
    });
  }
  signal.throwIfAborted();
  const alle = passend();
  const teil = alle.slice(0, VORGABEN.ereignisseMax);
  const mehr = teil.length < alle.length;
  return { ereignisse: teil, letzte: mehr ? teil.at(-1)!.nr : Math.max(seit, letzteNr), stand: stand.peek(), ...(mehr && { mehr: true as const }) };
}

// Wartet, bis Louis' Befehl endet – höchstens sekunden (warteBisFrei an befehl/stapel). true: frei.
export function bisLouisFertig(sekunden: number, signal: AbortSignal): Promise<boolean> {
  const laeuft = () => aktiv.peek()?.quelle === "nutzer";
  if (!laeuft()) return Promise.resolve(true);
  if (!(sekunden > 0)) return Promise.resolve(false);
  return new Promise((fertig) => {
    let aus: (() => void) | null = null;
    const ende = (frei: boolean) => {
      clearTimeout(uhr);
      signal.removeEventListener("abort", ab);
      queueMicrotask(() => aus?.());
      fertig(frei);
    };
    const ab = () => ende(false);
    const uhr = setTimeout(() => ende(!laeuft()), sekunden * 1000);
    signal.addEventListener("abort", ab, { once: true });
    aus = aktiv.subscribe(() => void (!laeuft() && ende(true)));
  });
}

// ── Fortschritt (monoton: verteiler.ts) ──────────────────────────────────────────────────────────────────

// Schritt i von n: sein Fortschritt 0…1 landet auf [von, bis] des ganzen Aufrufs
export function teilFortschritt(kx: FernKontext, von: number, bis: number): FernKontext {
  const f = kx.fortschritt;
  if (!f) return kx;
  return { ...kx, fortschritt: (a, text) => f(a === undefined ? undefined : von + Math.min(1, Math.max(0, a)) * (bis - von), text) };
}
