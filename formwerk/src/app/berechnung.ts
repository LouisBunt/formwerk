// Lage der Berechnung (Oberfläche): ein kaputter, hängender oder wiederholt sterbender Kern führt
// nie in eine Sackgasse. Formwerk beendet nie von selbst einen rechnenden Kern – es zeigt die Lage (Signal `berechnung`
// in zustand.ts, Band über der Ansicht in ui/BerechnungsBand.tsx) und bietet Auswege an:
//   Neu starten               nativ: kern-neustart (electron/kernprozess.cjs), WASM: PortKern.vonHandNeuStarten()
//   Letzte Sicherung öffnen   eine wartende Wiederherstellung (projekt.ts wiederherstellen), der Autosave dieser Sitzung
//                             (projekt.ts autosaveOeffnen) bzw. das gespeicherte Projekt (zuletztOeffnen des
//                             Startfensters) – ist die Berechnung ausgefallen, startet sie vorher neu
//   Mit eingebautem Rechner   nur nativ: der Hauptprozess nimmt für diese Sitzung den WASM-Kern und lädt die Oberfläche
//   weiterarbeiten            neu (main.cjs kern-eingebaut); deren Start bietet den Autosave an (electron/sitzung.cjs)
// Quellen: nativ der Zustand des Kern-Hosts und der neue Port nach jedem seiner Starts (preload.cjs reicht kern-zustand,
// kern-port und kern-abgestuerzt als Nachricht an die Seite); WASM die Ereignisse des PortKern (onZustand, onAusfall,
// onWiederhergestellt). Bei beiden die älteste offene Anfrage (laufendSeit): läuft sie länger als RECHNET_LANGE_MS, heißt
// die Lage „rechnet“ – das Band zeigt die Sekunden und „Neu starten“, mehr nicht.
// Nativ hat der Neustart des Hosts keine Frist (kernprozess.cjs startet neu, bis er „bereit“ meldet oder dreimal
// scheiterte): hängt er dabei, hieße es für immer „startet neu“. Dauert „startet“ länger als STARTET_LANGE_MS, nennt das
// Band die Sekunden und bietet „Neu starten“ und den eingebauten Rechner an. Der WASM-Kern hat seine Startfrist selbst.
// Nach jedem Neustart: Caches leeren (Regionen, Teil-Caches – deren Handles waren nie gesichert) und sagen, welche Objekte
// der Szene nicht zurückkamen: nativ die `verloren` des Hosts (journalVerloren: alle) und Handles, deren Sicherung der Host
// nie bestätigt hat und die er nicht mehr kennt; WASM `verloren` aus dem Bericht.
// Die Texte sind Alltagssprache – „Berechnung“, nie „Kern“ (scripts/kernband-ui-test.tsx prüft sie gegen
// src/befehle/woerter.ts). Was genau geschah, geht ins Protokoll (console.warn → main.cjs → formwerk.log).

import { effect } from "@preact/signals";
import { meldung } from "../befehle/rahmen.ts";
import { befehl, befehlAnmelden, direktSetzen, skriptSetzen } from "../befehle/register.ts";
import type { SkriptHilfe } from "../fern/protokoll.ts";
import type { AusfallEreignis, KernZustand, WiederherstellungsBericht } from "../kern2/client.ts";
import type { Handle } from "../kern2/protokoll.ts";
import { kernPlattform, type KernPortNachricht, type KernZustandNachricht, type NeuGeladen } from "../plattform.ts";
import type { Szene, SzObjekt } from "../szene/szene.ts";
import { kernHinweis } from "./kernhinweis.ts";
import { autosaveOeffnen, autosaveStand, projektGeneration, projektName, projektPfad, wiederherstellen, wiederherstellung } from "./projekt.ts";
import { zuletztOeffnen } from "./ui/Startfenster.tsx";
import { type BerechnungsLage, beiSchritt, berechnung, berechnungArt, k, kernBereit, uebernehmen, unbestaetigt, verlaufEintraege, verlorenGemeldet, zustand } from "./zustand.ts";
import { tr } from "../sprache/sprache.ts";

export const RECHNET_LANGE_MS = 10_000;
export const STARTET_LANGE_MS = 20_000;
const TAKT_MS = 1000; // so oft ein Blick auf die älteste offene Anfrage und die Dauer von „startet“
const BEREIT_WARTEN_MS = 60_000; // „Letzte Sicherung öffnen“ wartet so lange auf den Neustart

// Was berechnung.ts vom PortKern braucht (scripts/kernband-ui-test.tsx gibt einen Ersatz). laufendSeit: performance.now()
// beim Absenden der ältesten offenen Anfrage, null ohne offene (kern2/client.ts; ohne das Feld: nie „rechnet“).
export interface BeobachteterKern {
  readonly laufendSeit?: number | null;
  onZustand?: (z: KernZustand) => void;
  onAusfall?: (e: AusfallEreignis) => void;
  onWiederhergestellt?: (b: WiederherstellungsBericht) => void;
  onVorratVoll?: (text: string) => void;
  vonHandNeuStarten?(): Promise<WiederherstellungsBericht>;
}
// Nachrichten-Fenster: window in der App, ein Ersatz in den Tests
export interface NachrichtenFenster {
  addEventListener(art: "message", f: (e: MessageEvent) => void): void;
  removeEventListener(art: "message", f: (e: MessageEvent) => void): void;
  readonly location: { readonly origin: string };
}
export interface BerechnungsOptionen {
  art: "nativ" | "wasm";
  cachesLeeren?: () => void; // nach jedem Neustart (start.tsx: Regionen, Teil-Caches)
  jetzt?: () => number; // Uhr wie laufendSeit (Standard performance.now)
  taktMs?: number;
  fenster?: NachrichtenFenster; // Standard window
}

type GrundLage = Exclude<BerechnungsLage, { art: "rechnet" }>;
let quelle: { art: "nativ" | "wasm"; kern: BeobachteterKern; optionen: BerechnungsOptionen } | null = null;
let grundLage: GrundLage = { art: "bereit" }; // Zustand des Hosts bzw. des PortKern
let rechnetSeit: number | null = null; // ms seit der ältesten offenen Anfrage, sobald es mindestens RECHNET_LANGE_MS sind
let startetSeit: number | null = null; // Beginn von „startet“ (Uhr wie laufendSeit)
let startetLange: number | null = null; // nativ: ms seit startetSeit, sobald es mindestens STARTET_LANGE_MS sind
let uhrJetzt: () => number = () => performance.now();
let letzterGrund: string | undefined; // letzter Ausfall des WASM-Kerns (nur fürs Protokoll und das Signal)
let startWarten: (() => void) | null = null; // der Start scheiterte ganz: „Neu starten“ gibt ihm einen neuen Anlauf
let anhalten: (() => void) | null = null;
// „Neu starten“ von Hand, bis der Neustart da ist: dann heißt die Meldung „wurde neu gestartet“, nicht „war abgestürzt“
// bzw. „war ausgefallen“ (start.tsx onNeustart fragt neustartVonHand)
let vonHand = false;

const fehlerText = (f: unknown) => (f instanceof Error ? f.message : String(f));
const protokoll = (text: string) => console.warn(`[Berechnung] ${text}`);

// Gleich für die Anzeige: „rechnet“ zählt volle Sekunden – nur so oft ändert sich, was das Band zeigt
const sekunden = (l: BerechnungsLage) => (l.art === "rechnet" || l.art === "startet") && l.seitMs !== undefined ? Math.floor(l.seitMs / 1000) : null;
const gleich = (a: BerechnungsLage, b: BerechnungsLage) =>
  a.art === b.art && sekunden(a) === sekunden(b) && (a.art === "ausgefallen" ? a.grund : undefined) === (b.art === "ausgefallen" ? b.grund : undefined);
function lageAktualisieren() {
  const neu: BerechnungsLage =
    grundLage.art === "bereit" && rechnetSeit !== null ? { art: "rechnet", seitMs: rechnetSeit } : grundLage.art === "startet" && startetLange !== null ? { art: "startet", seitMs: startetLange } : grundLage;
  if (!gleich(berechnung.peek(), neu)) berechnung.value = neu;
}
function grundSetzen(l: GrundLage) {
  if (l.art !== "startet") startetSeit = startetLange = null;
  else if (grundLage.art !== "startet" || startetSeit === null) startetSeit = uhrJetzt();
  grundLage = l;
  if (l.art !== "bereit") rechnetSeit = null; // wer neu startet oder ausfiel, rechnet nicht mehr
  if (l.art === "ausgefallen") vonHand = false; // der Neustart von Hand kam nicht zustande
  lageAktualisieren();
}
// Für start.tsx (onNeustart des nativen Kerns): kommt der neue Host, weil jemand „Neu starten“ gewählt hat?
export const neustartVonHand = (): boolean => vonHand;
const NEU_GESTARTET = tr("Die Berechnung wurde neu gestartet – alle Teile sind zurück.");

// ── Start und Quellen ────────────────────────────────────────────────────────────────────────────────────────────
// Ab jetzt beobachten (start.tsx, sobald der Kern da ist). Ein zweiter Aufruf ersetzt den ersten; Rückgabe hält an.
export function berechnungStarten(kern: BeobachteterKern, optionen: BerechnungsOptionen): () => void {
  anhalten?.();
  quelle = { art: optionen.art, kern, optionen };
  berechnungArt.value = optionen.art;
  startWarten = null;
  rechnetSeit = null;
  const jetzt = optionen.jetzt ?? (() => performance.now());
  uhrJetzt = jetzt;
  grundSetzen({ art: "bereit" });
  const los: (() => void)[] = [];
  if (optionen.art === "nativ") {
    const f: NachrichtenFenster | null = optionen.fenster ?? (typeof window === "undefined" ? null : window);
    if (f) {
      const hoeren = (e: MessageEvent) => nachricht(e, f);
      f.addEventListener("message", hoeren);
      los.push(() => f.removeEventListener("message", hoeren));
    }
    kernPlattform.zustandAnfordern(); // der jetzige Zustand des Hosts kommt als Nachricht
  } else {
    kern.onZustand = wasmZustand;
    kern.onAusfall = (e) => {
      letzterGrund = e.grund;
      protokoll(`ausgefallen (${e.fehlstarts}. Mal in Folge, danach ${e.zustand}): ${e.grund}`);
      if (e.zustand === "ausgefallen") grundSetzen({ art: "ausgefallen", grund: e.grund });
    };
    kern.onWiederhergestellt = nachWiederherstellung;
    kern.onVorratVoll = (text) => void (meldung.value = { text, art: "warnung" });
    const z = (kern as { zustand?: KernZustand }).zustand;
    if (z) wasmZustand(z);
    los.push(() => {
      kern.onZustand = kern.onAusfall = kern.onWiederhergestellt = kern.onVorratVoll = undefined;
    });
  }
  const uhr = setInterval(() => {
    const seit = kern.laufendSeit ?? null;
    const dauer = seit === null ? null : jetzt() - seit;
    const neu = dauer !== null && dauer >= RECHNET_LANGE_MS ? dauer : null;
    const startet = optionen.art === "nativ" && grundLage.art === "startet" && startetSeit !== null ? jetzt() - startetSeit : null;
    const lange = startet !== null && startet >= STARTET_LANGE_MS ? startet : null;
    if (neu === rechnetSeit && lange === startetLange) return;
    rechnetSeit = neu;
    startetLange = lange;
    lageAktualisieren();
  }, optionen.taktMs ?? TAKT_MS);
  los.push(() => clearInterval(uhr));
  const stop = () => {
    for (const f of los.splice(0)) f();
    if (anhalten === stop) anhalten = null;
    if (quelle?.kern === kern) quelle = null;
  };
  anhalten = stop;
  return stop;
}

// Nativ: Zustand, Absturz und neuer Port des Hosts – nur Nachrichten der eigenen Seite (Zellen sind fremde Rahmen)
function nachricht(e: MessageEvent, f: NachrichtenFenster) {
  if (e.source !== f || e.origin !== f.location.origin) return;
  const d = e.data as (Omit<Partial<KernZustandNachricht>, "meldung"> & Partial<KernPortNachricht> & { formwerkKern?: string; meldung?: SchreibMeldung }) | null;
  if (!d || typeof d !== "object") return;
  if (d.formwerkKern === "zustand") {
    if (typeof d.hinweis === "string" && d.hinweis && kernHinweis.value !== d.hinweis) {
      kernHinweis.value = d.hinweis;
      meldung.value = { text: tr`Achtung: ${d.hinweis}`, art: "warnung" };
    }
    const text = d.meldung && typeof d.meldung === "object" ? schreibMeldungText(d.meldung) : null;
    if (text) meldung.value = { text, art: "warnung" };
    if (d.zustand === "bereit") grundSetzen({ art: "bereit" });
    else if (d.zustand === "startet") grundSetzen({ art: "startet" });
    else if (d.zustand === "ausgefallen") grundSetzen({ art: "ausgefallen" });
  } else if (d.formwerkKern === "abgestuerzt") {
    if (grundLage.art !== "ausgefallen") grundSetzen({ art: "startet" });
  } else if (d.formwerkKern === "port") void nachNativemNeustart(d.verloren, d.journalVerloren === true);
}

// Nativ: der Kern-Host kann nicht schreiben (electron/kernhost.mjs, je Störung einmal). „sicherung“: Journal oder Shapes
// lassen sich nicht sichern – ist der Datenträger voll (oder das Kontingent erschöpft), sagt die Meldung das und was hilft:
// erst Platz schaffen, dann speichern (ohne Platz scheitert auch das Speichern); „diagnose“: es wird weitergerechnet, nur ein
// Absturz ließe sich nicht nachvollziehen. Die Felder kommen aus einer Nachricht und werden hier geprüft.
type SchreibMeldung = { art?: unknown; code?: unknown; grund?: unknown };
const PLATTE_VOLL = tr("Auf dem Datenträger ist kein Platz mehr – Formwerk kann neue Teile nicht mehr gegen einen Absturz sichern. Bitte Platz schaffen und dann speichern.");
function schreibMeldungText(m: SchreibMeldung): string | null {
  const grund = typeof m.grund === "string" && m.grund ? m.grund : tr("unbekannter Grund");
  if (m.art === "sicherung") return m.code === "ENOSPC" || m.code === "EDQUOT" ? PLATTE_VOLL : tr`Die Absturz-Sicherung lässt sich nicht schreiben (${grund}) – neue Teile kämen nach einem Absturz nicht zurück. Bitte speichern.`;
  if (m.art === "diagnose") return tr`Formwerk rechnet weiter, kann einen Absturz aber nicht aufzeichnen: ${grund}.`;
  return null;
}

function wasmZustand(z: KernZustand) {
  if (z === "bereit") grundSetzen({ art: "bereit" });
  else if (z === "neustart") grundSetzen({ art: "startet" });
  else grundSetzen({ art: "ausgefallen", ...(letzterGrund !== undefined && { grund: letzterGrund }) });
}

function cachesLeeren() {
  try {
    quelle?.optionen.cachesLeeren?.();
  } catch (f) {
    protokoll(`Caches nicht geleert: ${fehlerText(f)}`);
  }
}

// Der native Host kam neu (der erste Port gehört dem Start – den sieht dieses Modul nie): Caches, dann was fehlt.
// Ohne Verlust bleibt nach einem Absturz die Meldung von start.tsx stehen; nach „Neu starten“ von Hand steht NEU_GESTARTET.
async function nachNativemNeustart(verloren: unknown, journalVerloren: boolean) {
  const vonHandDa = vonHand;
  vonHand = false;
  cachesLeeren();
  // Was die Oberfläche kennt: Szene und Verlauf (Rückgängig/Wiederholen bringt ein Handle zurück)
  const bekannt = new Set(bekannteHandles());
  if (journalVerloren) {
    protokoll("nach dem Neustart: Journal unlesbar – nichts kam zurück");
    if (!verlorenMelden(bekannt, true) && vonHandDa) meldung.value = { text: NEU_GESTARTET, art: "info" };
    return;
  }
  const fehlt = new Set<Handle>((Array.isArray(verloren) ? verloren : []).filter((h): h is Handle => Number.isInteger(h) && bekannt.has(h)));
  // Nie bestätigte Handles standen vielleicht nie im Journal – nachfragen (huelle ist billig); nicht_gefunden heißt weg
  const fraglich = unbestaetigt(bekannt).filter((h) => !fehlt.has(h));
  if (fraglich.length) {
    let kern: ReturnType<typeof k> | null = null;
    try {
      kern = k();
    } catch {
      /* Kern noch nicht übergeben (Start): dann zählt nur, was der Host meldet */
    }
    if (kern) {
      const k2 = kern;
      const weg = await Promise.all(fraglich.map((h) => k2.anfrage("huelle", { handle: h }).then(() => null, (f: { code?: string }) => (f?.code === "nicht_gefunden" ? h : null))));
      for (const h of weg) if (h !== null) fehlt.add(h);
    }
  }
  if (fehlt.size) protokoll(`nach dem Neustart nicht zurück (Körper-Nummern): ${[...fehlt].sort((a, b) => a - b).join(", ")}`);
  if (!verlorenMelden(fehlt) && vonHandDa) meldung.value = { text: NEU_GESTARTET, art: "info" };
}

// WASM: ein Ersatz-Worker rechnet (nach einem Ausfall oder „Neu starten“)
function nachWiederherstellung(b: WiederherstellungsBericht) {
  const vonHandDa = vonHand;
  vonHand = false;
  cachesLeeren();
  if (!b.ok) return;
  if (b.verloren.length) protokoll(`nach dem Neustart nicht zurück (Körper-Nummern): ${b.verloren.join(", ")}`);
  const bekannt = new Set(bekannteHandles());
  if (!verlorenMelden(new Set(b.verloren.filter((h) => bekannt.has(h))))) meldung.value = { text: vonHandDa ? NEU_GESTARTET : tr("Die Berechnung war ausgefallen und läuft wieder – alle Teile sind zurück."), art: "info" };
}

// ── Was nach einem Neustart fehlt ─────────────────────────────────────────────────────────────────────────────────
const objektHandlesVon = (o: SzObjekt): Handle[] => [...("handle" in o ? [o.handle] : []), ...(o.art === "koerper" && o.basisHandle !== undefined ? [o.basisHandle] : [])];
const objektHandles = (s: Szene): Handle[] => [...s.objekte.values()].flatMap(objektHandlesVon);
// Alle Handles des geladenen Projekts: die Szene und jeder Stand im Verlauf
function bekannteHandles(): Handle[] {
  const aus = new Set(objektHandles(zustand.peek().szene));
  for (const e of verlaufEintraege().eintraege) for (const h of objektHandles(e.zustand.szene)) aus.add(h);
  return [...aus];
}

// Objekte der Szene, deren Shape (oder Basis) zu den verlorenen Handles gehört – „alle“: jedes Objekt mit Shape
export function betroffeneObjekte(szene: Szene, verloren: ReadonlySet<Handle> | "alle"): { id: string; name: string }[] {
  const aus: { id: string; name: string }[] = [];
  for (const o of szene.objekte.values()) {
    const hs = objektHandlesVon(o);
    if (hs.length && (verloren === "alle" || hs.some((h) => verloren.has(h)))) aus.push({ id: o.id, name: o.name });
  }
  return aus;
}

// Ein anderes Projekt geladen (Öffnen, Neu, Wiederherstellen): seine Shapes sind gesund – was fürs vorige festgehalten
// war, gilt nicht mehr
beiSchritt((e) => {
  if (e.art === "laden" && verlorenGemeldet.peek()) verlorenGemeldet.value = null;
});

// Tote Handles festhalten – dauerhaft für dieses Projekt, zusammen mit dem schon Festgehaltenen (ein anderes Projekt
// beginnt von vorn). Die Meldung nennt, was davon jetzt in der Szene steht; true: es gab etwas zu melden.
function verlorenMelden(fehlt: ReadonlySet<Handle>, alle = false): boolean {
  if (!fehlt.size) return false;
  const generation = projektGeneration();
  const bisher = verlorenGemeldet.peek();
  const vorige = bisher?.generation === generation ? bisher : null;
  verlorenGemeldet.value = { generation, handles: new Set([...(vorige?.handles ?? []), ...fehlt]), ...((alle || vorige?.alle) && { alle: true as const }) };
  const objekte = betroffeneObjekte(zustand.peek().szene, fehlt);
  // ersetzt „… deine Teile sind wiederhergestellt“ (start.tsx onNeustart): sie sind es nicht ganz
  if (objekte.length) meldung.value = { text: tr`Die Berechnung läuft wieder, aber ${anzahlText(objekte.length)} nicht zurück: ${namenText(objekte)}.`, art: "warnung" };
  return objekte.length > 0;
}

const anzahlText = (n: number) => (n === 1 ? tr("ein Teil kam") : tr`${n} Teile kamen`);
export function namenText(objekte: readonly { name: string }[], hoechstens = 3): string {
  const namen = objekte.slice(0, hoechstens).map((o) => `„${o.name}“`).join(", ");
  return objekte.length > hoechstens ? tr`${namen} und ${objekte.length - hoechstens} weitere` : namen;
}
// Text im Band: was fehlt und was das heißt
export function verlorenText(objekte: readonly { name: string }[]): string {
  const eins = objekte.length === 1;
  return tr`${eins ? tr("Ein Teil kam") : tr`${objekte.length} Teile kamen`} nach dem Neustart nicht zurück: ${namenText(objekte)}. Solange ${eins ? tr("es in der Szene ist") : tr("sie in der Szene sind")}, lässt sich nicht speichern.`;
}
// Im Band: die Objekte der Szene mit einem toten Handle (gelöscht, ein anderes Projekt geöffnet: nichts) – Rückgängig,
// das eines zurückbringt, zeigt es wieder
export function verlorenJetzt(): { id: string; name: string }[] {
  const m = verlorenGemeldet.value;
  const s = zustand.value.szene;
  return m && m.generation === projektGeneration() ? betroffeneObjekte(s, m.handles) : [];
}

// ── Texte der Lagen ──────────────────────────────────────────────────────────────────────────────────────────────
export function lageText(l: BerechnungsLage): string {
  switch (l.art) {
    case "startet":
      return l.seitMs === undefined ? tr("Die Berechnung startet neu – gleich geht es weiter.") : tr`Die Berechnung startet neu – das dauert schon ${Math.floor(l.seitMs / 1000)} s.`;
    case "ausgefallen":
      return tr("Die Berechnung ist ausgefallen und startet nicht mehr von selbst.");
    case "rechnet":
      return tr`Die Berechnung läuft seit ${Math.floor(l.seitMs / 1000)} s.`;
    default:
      return "";
  }
}

// ── Auswege ──────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Ausweg {
  id: "neustart" | "sicherung" | "eingebaut" | "auswaehlen" | "ausblenden";
  text: string;
  titel: string;
  primaer?: true;
  tun: () => void;
}
export type SicherungsZiel = { art: "wiederherstellung"; name: string } | { art: "autosave"; name: string } | { art: "datei"; name: string; pfad: string };
// Was „Letzte Sicherung öffnen“ öffnen würde – der neueste gesicherte Stand: der Autosave dieser Sitzung, solange er zum
// geladenen Projekt gehört (er ist neuer als die Datei – gespeichert räumt ihn weg – und als eine wartende
// Wiederherstellung: die stammt von einer früheren Oberfläche oder gehörte zu einem Stand vor dem letzten Laden), sonst
// eine wartende Wiederherstellung, sonst das gespeicherte Projekt – null, wenn es nichts davon gibt (dann fehlt der Knopf). Liest Signale:
// im Band reaktiv.
export function sicherungsZiel(): SicherungsZiel | null {
  const a = autosaveStand.value;
  void zustand.value; // ein anderes Projekt geladen: neu ableiten
  if (a && a.generation === projektGeneration()) return { art: "autosave", name: a.info.name };
  const w = wiederherstellung.value;
  if (w) return { art: "wiederherstellung", name: w.info.name };
  const pfad = projektPfad.value;
  return pfad ? { art: "datei", name: projektName.value, pfad } : null;
}
const sicherungTitel = (z: SicherungsZiel) =>
  z.art === "wiederherstellung" ? tr`Den automatisch gesicherten Stand von „${z.name}“ öffnen` : z.art === "autosave" ? tr`„${z.name}“ so öffnen, wie es zuletzt automatisch gesichert wurde` : tr`„${z.name}“ so öffnen, wie es zuletzt gespeichert wurde`;

// Auswege einer Lage, in der Reihenfolge des Bands
export function auswegeFuer(l: BerechnungsLage, o: { art: "nativ" | "wasm" | null; ziel: SicherungsZiel | null; eingebautMoeglich: boolean }): Ausweg[] {
  if (l.art === "bereit" || (l.art === "startet" && l.seitMs === undefined)) return [];
  const neu: Ausweg = {
    id: "neustart",
    text: tr("Neu starten"),
    titel: l.art === "rechnet" ? tr("Bricht die laufende Berechnung ab und startet frisch – was schon fertig war, bleibt") : tr("Die Berechnung frisch starten – was schon fertig war, kommt zurück"),
    primaer: true,
    tun: berechnungNeuStarten,
  };
  if (l.art === "rechnet") return [neu];
  const aus: Ausweg[] = [neu];
  // Die Sicherung öffnen braucht eine laufende Berechnung – startet sie gerade (zu lange), hilft das nicht
  if (o.ziel && l.art === "ausgefallen") aus.push({ id: "sicherung", text: tr("Letzte Sicherung öffnen"), titel: sicherungTitel(o.ziel), tun: () => void letzteSicherungOeffnen() });
  if (o.art === "nativ" && o.eingebautMoeglich)
    aus.push({
      id: "eingebaut",
      text: tr("Mit eingebautem Rechner weiterarbeiten"),
      titel: tr("Formwerk lädt neu und rechnet bis zum nächsten Start mit dem eingebauten Rechner (etwas langsamer). Der zuletzt automatisch gesicherte Stand wird angeboten – was danach kam, fehlt."),
      tun: () => void mitEingebautemRechner(),
    });
  return aus;
}
export function auswegeVerloren(objekte: readonly unknown[], ziel: SicherungsZiel | null): Ausweg[] {
  const eins = objekte.length === 1;
  return [
    ...(ziel ? [{ id: "sicherung" as const, text: tr("Letzte Sicherung öffnen"), titel: sicherungTitel(ziel), primaer: true as const, tun: () => void letzteSicherungOeffnen() }] : []),
    { id: "auswaehlen", text: eins ? tr("Teil auswählen") : tr("Teile auswählen"), titel: eins ? tr("Das fehlende Teil auswählen – danach lässt es sich löschen") : tr("Die fehlenden Teile auswählen – danach lassen sie sich löschen"), tun: verlorenAuswaehlen },
    { id: "ausblenden", text: tr("Ausblenden"), titel: tr("Diesen Hinweis schließen"), tun: verlorenAusblenden },
  ];
}

// „Neu starten“ (Band, Befehlssuche): nativ über den Hauptprozess, WASM über den PortKern; nach einem ganz gescheiterten
// Start ein neuer Anlauf. Das Band zeigt sofort „startet neu“.
export function berechnungNeuStarten(): void {
  if (startWarten) {
    const weiter = startWarten;
    startWarten = null;
    grundSetzen({ art: "startet" });
    weiter();
    return;
  }
  const q = quelle;
  if (!q) return;
  protokoll(`Neustart von Hand (${berechnung.peek().art})`);
  if (q.art === "nativ") {
    if (kernPlattform.neustart()) {
      grundSetzen({ art: "startet" });
      startetSeit = uhrJetzt(); // ein neuer Anlauf: die Zeit beginnt von vorn
      startetLange = null;
      lageAktualisieren();
      vonHand = true;
    }
    return;
  }
  const lauf = q.kern.vonHandNeuStarten?.();
  if (!lauf) return;
  grundSetzen({ art: "startet" });
  vonHand = true;
  void lauf.then(
    (b) => b.ok || protokoll(`Neustart von Hand gescheitert: ${b.fehler ?? "ohne Grund"}`),
    (f) => protokoll(`Neustart von Hand gescheitert: ${fehlerText(f)}`),
  );
}

// Bis die Berechnung rechnet (bereit oder beschäftigt) und der Oberfläche übergeben ist (kernBereit – nach einem ganz
// gescheiterten Start kommt sie erst nach den Plugins, start.tsx) – ist sie ausgefallen, mit einem Neustart. false: sie
// fiel wieder aus oder kam nicht binnen `ms`
const laeuft = (a: BerechnungsLage["art"]) => (a === "bereit" || a === "rechnet") && kernBereit.peek();
export function bisBereit(ms = BEREIT_WARTEN_MS): Promise<boolean> {
  const jetzt = berechnung.peek().art;
  if (laeuft(jetzt)) return Promise.resolve(true);
  if (jetzt === "ausgefallen") berechnungNeuStarten();
  return new Promise((ok) => {
    let fertig = false;
    let stop: (() => void) | null = null;
    const ende = (ja: boolean) => {
      if (fertig) return;
      fertig = true;
      clearTimeout(uhr);
      queueMicrotask(() => stop?.());
      ok(ja);
    };
    const uhr = setTimeout(() => ende(false), ms);
    stop = effect(() => {
      const a = berechnung.value.art;
      void kernBereit.value; // auch auf die Übergabe hören
      if (laeuft(a)) ende(true);
      else if (a === "ausgefallen") ende(false);
    });
  });
}

// „Letzte Sicherung öffnen“: erst muss die Berechnung laufen (Projekte lesen braucht sie), dann der Weg des Startfensters
// – ungespeicherte Änderungen fragt er wie dort. true: geöffnet
export async function letzteSicherungOeffnen(): Promise<boolean> {
  const ziel = sicherungsZiel();
  if (!ziel) {
    meldung.value = { text: tr("Es gibt noch keine Sicherung – das Projekt ist weder gespeichert noch automatisch gesichert."), art: "info" };
    return false;
  }
  if (!(await bisBereit())) {
    meldung.value = { text: tr("Die Berechnung startet nicht – die Sicherung lässt sich erst öffnen, wenn sie wieder läuft."), art: "fehler" };
    return false;
  }
  try {
    const ja = ziel.art === "wiederherstellung" ? await wiederherstellen() : ziel.art === "autosave" ? await autosaveOeffnen() : await zuletztOeffnen({ pfad: ziel.pfad, name: ziel.name });
    if (ja) verlorenGemeldet.value = null;
    return ja;
  } catch (f) {
    meldung.value = { text: tr`Die Sicherung ließ sich nicht öffnen: ${fehlerText(f)}`, art: "fehler" };
    return false;
  }
}

// „Mit eingebautem Rechner weiterarbeiten“ (nur nativ): der Hauptprozess beendet den Kern-Host und lädt neu
export function mitEingebautemRechner(): boolean {
  if (quelle?.art !== "nativ") return false;
  protokoll("Wechsel auf den eingebauten Rechner – die Oberfläche lädt neu");
  return kernPlattform.eingebaut();
}

export function verlorenAuswaehlen(): void {
  const z = zustand.peek();
  const ids = verlorenJetzt().map((o) => o.id);
  if (ids.length) uebernehmen(tr("Auswahl"), { ...z, auswahl: { objekte: ids, teile: [] } }, true);
}
// Weggeklickt sind die gezeigten Objekte – was nur der Verlauf kennt, bleibt festgehalten (Rückgängig zeigt es wieder)
export function verlorenAusblenden(): void {
  const m = verlorenGemeldet.peek();
  if (!m) return;
  const gezeigt = new Set<Handle>();
  for (const id of verlorenJetzt().map((o) => o.id)) {
    const o = zustand.peek().szene.objekte.get(id);
    if (o) for (const h of objektHandlesVon(o)) gezeigt.add(h);
  }
  const rest = new Set([...m.handles].filter((h) => !gezeigt.has(h)));
  verlorenGemeldet.value = rest.size && m.generation === projektGeneration() ? { ...m, handles: rest } : null;
}

// ── Erster Start gescheitert ─────────────────────────────────────────────────────────────────────────────────────
// Auch der eingebaute Rechner startet nicht (Laden, Selbsttest): statt „startet …“ für immer das Band „ausgefallen“.
// Erfüllt sich, sobald jemand „Neu starten“ wählt – start.tsx versucht den Start dann noch einmal.
export function startGescheitert(fehler: unknown): Promise<void> {
  protokoll(`Start gescheitert: ${fehlerText(fehler)}`);
  anhalten?.();
  quelle = null;
  berechnungArt.value = null;
  rechnetSeit = null;
  grundSetzen({ art: "ausgefallen", grund: fehlerText(fehler) });
  return new Promise<void>((weiter) => (startWarten = weiter));
}

// ── Nach dem Neuladen der Oberfläche ───────────────────────────────────────────────────────────────────
export function neuGeladenText(r: NeuGeladen): string {
  const danach = tr("Was automatisch gesichert war, lässt sich im Startfenster wiederherstellen.");
  if (r.art === "eingebaut") return tr`Formwerk rechnet jetzt mit dem eingebauten Rechner – etwas langsamer, bis zum nächsten Start. ${danach}`;
  const wie = r.mal > 1 ? tr`, zum ${r.mal}. Mal in kurzer Zeit` : "";
  return tr`Die Oberfläche ist ausgefallen (${r.text}${wie}) und wurde neu geladen. ${danach}`;
}
// Einmal beim Start: hat der Hauptprozess die Oberfläche neu geladen, steht der Grund sichtbar da
export async function neuGeladenMelden(): Promise<NeuGeladen | null> {
  const r = await kernPlattform.neuGeladen();
  if (!r) return null;
  console.warn(`[Oberfläche] neu geladen: ${r.art === "absturz" ? `${r.grund}, ${r.mal}. Mal` : "eingebauter Rechner"}`);
  meldung.value = { text: neuGeladenText(r), art: "warnung" };
  return r;
}

// ── Befehl „Berechnung neu starten“ (Befehlssuche) ───────────────────────────────────────────────────────────────
export const NEUSTART_BEFEHL = "app.berechnungNeustart";
// Per Fern nicht: ein Neustart bricht ab, was gerade rechnet – auch Arbeit am Fenster
const NEUSTART_SKRIPT: SkriptHilfe = {
  fern: false,
  ablauf: [tr("Nur am Fenster (Befehlssuche oder Band über der Ansicht): ein Neustart bricht ab, was gerade rechnet")],
  beispiele: [],
};
export function berechnungAnmelden(): void {
  if (!befehl(NEUSTART_BEFEHL))
    befehlAnmelden({
      id: NEUSTART_BEFEHL,
      typ: "werkzeug",
      kategorie: "ansicht",
      gruppe: "ansicht",
      name: tr("Berechnung neu starten"),
      symbol: "⟳",
      nichtInLeiste: true,
      suchbegriffe: ["neu starten", "neustart", "restart", "berechnung", "rechnet", "hängt", "absturz", "abgestürzt", "ausgefallen", "kern", "kernel", "wasm", "reset"],
      beschreibung: tr("Die Berechnung beenden und frisch starten – wenn sie hängt oder ausgefallen ist. Was schon fertig war, bleibt."),
    });
  direktSetzen(NEUSTART_BEFEHL, berechnungNeuStarten);
  skriptSetzen(NEUSTART_BEFEHL, NEUSTART_SKRIPT);
}
