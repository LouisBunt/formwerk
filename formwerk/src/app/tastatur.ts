// Tastatur der Oberfläche 2.0: eine Stelle, die alle Tasten über die zentrale Belegung (befehle/tasten.ts)
// auflöst. Zahlen gehen in die Felder des laufenden Befehls, auch ohne vorher ins Feld zu klicken.
//
// Optionen und Gruppen des Befehls (Bohrung: G = Größe weiter, Umschalt+G zurück) kommen aus
// anforderungsTasten() im Rahmen – dieselbe Tabelle nutzen Tests und Fernsteuerung. Escape der Reihe nach:
// offene Ausklappliste zu → Befehl abbrechen → Auswahl aufheben. Bedient die Fernsteuerung den Befehl, gilt
// für den Nutzer von der Tastatur nur Escape (bricht ab); die Kamera bleibt frei (bindung2.ts).
// Ziehen und Verschieben laufen als Befehl (ziehen.ts): Zahlen gehen in die Felder
// X/Y/Z – die erste Ziffer ins Feld der dominanten Achse (Anforderung.feldStart), auch mit gehaltener Umschalttaste
// (Präzision; ausgewertet über e.code). x/y/z sperren die Achse auch mit gehaltener Umschalt- oder Strg-Taste. Solange
// die Maustaste beim Ziehen gedrückt ist, lösen Strg+Z/Strg+Y nichts aus (sonst bräche ein Rückgängig den Zug ab).

import { skizzeAktiv, skizzenUmleitung, skizzeVerlassen } from "../skizze/modus.ts";
import { signal } from "@preact/signals";
import { abbrechen, aktiv, type Anforderung, anforderung, anforderungsTasten, antworten, type EingabeFehler, eingabeAbweisen, eingabeSatz, folgeFelder, kernDa, type LaufErgebnis, leistenZahlen, meldung, meldungAufraeumen, naechsteAnforderung, rueckgaengigAntwort, starten, type TastenWahl, zahlenVerteilen, zahlLesen, zuletzt } from "../befehle/rahmen.ts";
import { befehl } from "../befehle/register.ts";
import { ausEreignis, nachschlagen } from "../befehle/tasten.ts";
import { plattform } from "../plattform.ts";
import { belegung, einstellen, einstellungen, type Bereich } from "../zustand/einstellungen.ts";
import { rahmenPlattform } from "../plattform.ts";
import { nachfrage, ueberschreibenFrage, ungespeichertKlaeren } from "./projekt.ts";
import { aktiveAnsicht2, strichAbbrechen } from "./ansicht/bindung2.ts";
import { ZAHLENMODUS_IDS } from "./ansicht/ziehen.ts";
import { auswahlModus, kernBereit, sucheOffen, uebernehmen, zustand } from "./zustand.ts";
import { schnitt, schnittBereich, schnittEinAus } from "./ansicht/schnitt.ts";
import { allesEinblenden, auswahlAusblenden } from "./sichtbarkeit.ts";
import { hilfeKontext, hilfeOffen, hilfeSchliessen, tourSchritt, tourStarten, willkommenOffen } from "./hilfe/zustand.ts";
import { erstwahl } from "../plugins/erstwahl-zustand.ts";
import { formelTextFuerBindung } from "../parameter/parameter.ts";
import { tr } from "../sprache/sprache.ts";

// Offene Ausklappliste einer kompakten Gruppe (Gruppen-Id). Hier statt in Kopf.tsx, weil Escape sie zuerst
// schließen muss – auch wenn der Fokus gar nicht in der Liste steht.
export const offeneListe = signal<string | null>(null);

// Gilt die offene Liste noch? Endet der Befehl oder verschwindet die Gruppe, ist sie von selbst zu.
// 1.1: die Überlauf-Liste der Vorschläge (Leiste ohne Befehl, Kopf.tsx) – Esc schließt auch sie zuerst
export const VORSCHLAG_LISTE = "vorschlaege";
export function listeOffen(): string | null {
  const id = offeneListe.peek();
  return id !== null && (anforderung.peek()?.gruppen?.some((g) => g.id === id) || (id === VORSCHLAG_LISTE && !aktiv.peek())) ? id : null;
}

// ── Fenster des App-Rahmens: Menü, Startfenster, Einstellungen, „Über“ – hier statt in den Komponenten, weil
// die Tastatur wissen muss, wem die Tasten gehören. Menü, Startfenster, „Über“ und die Ungespeichert-Nachfrage sind
// modal (sie bedienen ihre Tasten selbst); im Einstellungsfenster gehören nur Tasten mit Fokus darin dem Fenster.
export const menueOffen = signal<number | null>(null); // Index des offenen Hauptmenüs (Menue.tsx)
// „start“: beim Start (Esc/Klick daneben schließt nur), „neu“: über Datei → Neu (Esc/Klick daneben = leere Szene),
// „projekte“: über Datei → Meine Projekte … (bleibt auch bei offener Szene offen, Esc/Klick daneben kehrt zurück)
export const startfensterOffen = signal<"start" | "neu" | "projekte" | null>(null);
export const einstellungenOffen = signal<Bereich | null>(null); // Bereich, der offen ist
export const parameterOffen = signal(false); // 1.4: Parameter-Fenster (nicht modal, frei verschiebbar)
export const ueberOffen = signal(false);
// Kontextmenü (1.0, ui/Kontextmenue.tsx): Rechtsklick auf ein Objekt (Szenenbaum, Ansicht) oder ein Rezept – modal wie das Menü
export interface KontextEintrag {
  name: string;
  tun: () => void;
  testid: string;
  gesperrt?: boolean;
  titel?: string;
  taste?: string;
  warn?: boolean; // Löschen u. ä.
}
export type KontextTeil = KontextEintrag | "—";
export const kontextMenue = signal<{ x: number; y: number; titel: string; eintraege: readonly KontextTeil[] } | null>(null);
// Die Einführung (app/hilfe/) ist auch modal: ihre Tasten (Enter/→ weiter, ← zurück, Esc überspringen) bedient sie
// selbst; ebenso die Erstwahl der mitgelieferten Plugins (Enter/Esc übernehmen, Leertaste schaltet ein Häkchen)
export const rahmenModal = () => menueOffen.peek() !== null || startfensterOffen.peek() !== null || ueberOffen.peek() || nachfrage.peek() !== null || ueberschreibenFrage.peek() !== null || tourSchritt.peek() !== null || kontextMenue.peek() !== null || erstwahl.peek() !== null || willkommenOffen.peek();

// Neues Projekt über das Startfenster (Datei → Neu, Strg+N): es zeigt Leer, Vorlagen und zuletzt Geöffnetes
export function startfensterZeigen() {
  menueOffen.value = null;
  startfensterOffen.value = "neu";
}
// Projektübersicht jederzeit wieder öffnen (Datei → Meine Projekte …), ohne die offene Szene anzufassen
export function projekteZeigen() {
  menueOffen.value = null;
  startfensterOffen.value = "projekte";
}
// Leere Szene bzw. Öffnen – vorher fragen, wenn etwas ungespeichert ist
export async function neuesProjekt(): Promise<boolean> {
  if (!(await ungespeichertKlaeren(tr("Neues Projekt")))) return false;
  await nutzerStarten("datei.neu");
  return true;
}
export async function projektOeffnenFragen(): Promise<void> {
  if (await ungespeichertKlaeren(tr("Öffnen"))) await nutzerStarten("datei.oeffnen");
}
export function einstellungenZeigen(bereich: Bereich = "allgemein") {
  menueOffen.value = null;
  einstellungenOffen.value = bereich;
}
export function parameterZeigen() {
  menueOffen.value = null;
  parameterOffen.value = true;
}

// Bedient gerade die Fernsteuerung (Terminal/MCP)? Dann beantwortet die Oberfläche nichts.
export const ferngesteuert = () => aktiv.peek()?.quelle === "fern";

// Options-Tasten der Anforderung. Eine falsch vergebene Taste im Befehl (doppelt, reserviert) darf die
// Oberfläche nicht umwerfen: Warnung auf der Konsole (einmal je Anforderung), dann gehen nur die Knöpfe.
const gewarnt = new WeakSet<Anforderung>();
export function optionsTasten(f: Anforderung): Map<string, TastenWahl> {
  try {
    return anforderungsTasten(f);
  } catch (e) {
    if (!gewarnt.has(f)) {
      gewarnt.add(f);
      console.warn(`Optionstasten von „${f.hinweis}“ abgeschaltet: ${e instanceof Error ? e.message : String(e)}`);
    }
    return new Map();
  }
}

// Die Berechnung kommt erst nach dem Start der Plugins zur Oberfläche (app/start.tsx kernSetzen). Ein Befehl, der vorher
// startet, fände keinen Kern und ginge still verloren – so wartet der Klick sichtbar und startet dann von selbst. Ein
// späterer Klick oder Esc lösen den wartenden ab; kommt die Berechnung nicht, sagt es eine Meldung. null: jetzt starten.
const KERN_WARTEN_MS = 30_000;
let startWunsch = 0;
async function bisKernBereit(name: string): Promise<LaufErgebnis | null> {
  const nr = ++startWunsch;
  const text = tr`Formwerk startet noch – „${name}“ beginnt gleich von selbst`;
  meldung.value = { text, art: "info" };
  const da = await new Promise<boolean>((ja) => {
    let fertig = false;
    const ende = (x: boolean) => {
      if (fertig) return;
      fertig = true;
      clearTimeout(uhr);
      queueMicrotask(() => ab());
      ja(x);
    };
    const uhr = setTimeout(() => ende(false), KERN_WARTEN_MS);
    const ab = kernBereit.subscribe((b) => b && ende(true));
  });
  if (nr !== startWunsch) return { status: "ueberholt" };
  if (meldung.peek()?.text === text) meldung.value = null;
  if (da) return null;
  const grund = tr`Die Berechnung ist noch nicht bereit – „${name}“ startet nicht. Versuch es gleich noch einmal.`;
  meldung.value = { text: grund, art: "fehler" };
  return { status: "fehler", meldung: grund };
}

// Start durch den Nutzer (Werkzeug, Vorschlag, Taste): wie starten(), nur geht eine Ablehnung, nach der keine
// Frage mehr kam (k.ablehnen kurz vor dem Ende), nicht still verloren – sie steht im Laufergebnis, und die
// Oberfläche zeigt sie als Meldung (kein stilles „ein Loch fehlt“). Nur bei „fertig“:
// Fehler meldet der Rahmen selbst, einen Abbruch hat der Nutzer selbst ausgelöst.
// im Skizzenmodus leiten Rundung/Fase (b/c) zur Ecke und Push/Pull (o) zum Kurvenversatz weiter.
export async function nutzerStarten(id: string, parameter?: unknown): Promise<LaufErgebnis> {
  const u = skizzenUmleitung(id);
  if (u) id = u.id;
  const b = befehl(id);
  if (b?.ausfuehren && !b.direkt && !kernDa()) {
    const w = await bisKernBereit(b.name);
    if (w) return w;
  }
  const p = u?.parameter ?? parameter;
  const r = await starten(id, p !== undefined ? { parameter: p } : {});
  if (r.status === "fertig" && r.abgelehnt) meldung.value = { text: `${befehl(id)?.name ?? id}: ${r.abgelehnt.grund}`, art: "info" };
  return r;
}

// Die Eingabefelder der Befehlsleiste – immer frisch aus dem DOM, damit schnell Getipptes nie vor der
// Anmeldung eines Feldes ankommt
const felderJetzt = () => [...document.querySelectorAll<HTMLInputElement>(".befehlsleiste .feld input")];

export function bestaetigen() {
  const f = anforderung.peek();
  if (!f || f.quelle === "fern") return; // die Fern-Anforderung beantwortet nur der Client
  const rot = document.querySelector<HTMLInputElement>(".befehl-panel [aria-invalid='true'], .befehlsleiste [aria-invalid='true']");
  if (rot) return void rot.focus(); // rotes Feld – erst ändern oder Esc
  const felder = felderJetzt();
  const roh = felder.map((x) => x.value.trim());
  const namen = leistenZahlen(f).map((x) => x.name);
  const danach = folgeFelder(f);
  // Jede Abweisung sagt an der Leiste, was nicht geht und was stattdessen zu tippen ist (rahmen.ts eingabeSatz)
  const abweisen = (e: EingabeFehler) => {
    const i = "feld" in e ? e.feld : 0;
    if (e.warum !== "leer") felder[i]?.classList.add("falsch");
    felder[i]?.focus();
    eingabeAbweisen(eingabeSatz(e, namen, danach));
  };
  if (roh.some((t) => t !== "")) {
    // „40 20“ in einem Feld: die Maße verteilen sich auf dieses und die folgenden Felder (rahmen.ts zahlenVerteilen);
    // fragt der Befehl gleich danach weiter (folgeFelder), gehen überzählige Maße an diese Frage („40 20 15“)
    const verteilt = zahlenVerteilen(roh, { danach: danach.length });
    if (!verteilt.ok) return abweisen(verteilt);
    const texte = verteilt.texte;
    // Leere Felder: Vorgabe `leer` des Feldes; ohne Vorgabe nur am Ende erlaubt (dann kürzere Liste)
    const letztes = texte.findLastIndex((t) => t !== "");
    const werte: number[] = [];
    const formeln: (string | undefined)[] = [];
    for (let i = 0; i <= letztes; i++) {
      const v = texte[i] === "" ? (leistenZahlen(f)[i]?.leer ?? null) : zahlLesen(texte[i]);
      if (v === null) return abweisen({ warum: "fehlt", feld: i });
      werte.push(v);
      formeln.push(texte[i] ? formelTextFuerBindung(texte[i]) : undefined);
    }
    if (!antworten({ art: "werte", werte, ...(formeln.some(Boolean) && { formeln }) }) || !verteilt.rest.length) return;
    const rest = verteilt.rest.map((t) => zahlLesen(t)!);
    const restFormeln = verteilt.rest.map((t) => formelTextFuerBindung(t));
    // Die nächste Frage desselben Laufs nimmt den Rest, wenn sie die angekündigten Felder hat (sonst bleibt sie offen)
    void naechsteAnforderung(f).then((g) => {
      const n = g ? leistenZahlen(g).map((x) => x.name) : [];
      if (g && g.quelle !== "fern" && rest.every((_, j) => n[j] === danach[j])) antworten({ art: "werte", werte: rest, ...(restFormeln.some(Boolean) && { formeln: restFormeln }) });
    });
  } else if (f.fertigErlaubt) antworten({ art: "fertig" });
  else if (namen.length) abweisen({ warum: "leer", punkt: f.punkt });
}

// Taste des Ereignisses wie in der Belegung. normieren() wirft bei „+“ (deutsche Plus-Taste, Ziffernblock):
// dann gilt sie als keine Taste – sie hat keine Belegung, und ins Feld kommt das Zeichen trotzdem.
function tasteAus(e: KeyboardEvent): string | null {
  try {
    return ausEreignis(e);
  } catch {
    return null;
  }
}

function imFremdenFeld(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (felderJetzt().includes(t as HTMLInputElement)) return false;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
}

// Taste 1: Körper-Modus – eine Teilauswahl (Flächen, Kanten) wird zu ihren Körpern, damit
// danach Ziehen, Gizmo und Vereinen das Ganze meinen. Ein Schritt „Auswahl“ wie jeder Klick.
export function koerperModus() {
  auswahlModus.value = "koerper";
  const z = zustand.peek();
  if (!z.auswahl.teile.length) return;
  const objekte = [...new Set([...z.auswahl.objekte, ...z.auswahl.teile.map((t) => t.objekt)])].filter((id) => z.szene.objekte.has(id));
  uebernehmen(tr("Auswahl"), { ...z, auswahl: { objekte, teile: [] } }, true);
}

// F: auf die Auswahl einpassen (Körper der Teilauswahl mit); ohne gezeichnete Auswahl
// (nichts gewählt, ausgeblendet) alles – nicht das leere Bett
export function aufAuswahl() {
  const a = aktiveAnsicht2();
  if (!a) return;
  const w = zustand.peek().auswahl;
  const gezeichnet = new Set(a.ids());
  const ids = [...new Set([...w.objekte, ...w.teile.map((t) => t.objekt)])].filter((id) => gezeichnet.has(id));
  if (ids.length === 0) return a.alles();
  void a.kameraSetzen({ einpassen: ids }, true);
}

const AKTIONEN: Record<string, () => void> = {
  "befehle.suchen": () => (sucheOffen.value = true),
  "befehle.letztenWiederholen": () => zuletzt.peek()[0] && void nutzerStarten(zuletzt.peek()[0]),
  "auswahl.modusKoerper": koerperModus,
  "auswahl.modusFlaeche": () => (auswahlModus.value = "flaeche"),
  "auswahl.modusKante": () => (auswahlModus.value = "kante"),
  "auswahl.modusKurve": () => (auswahlModus.value = "kurve"),
  "auswahl.alles": () => {
    const z = zustand.peek();
    uebernehmen(tr("Alles auswählen"), { ...z, auswahl: { objekte: [...z.szene.objekte.keys()], teile: [] } }, true);
  },
  "auswahl.aufheben": () => {
    // Esc ohne laufenden Befehl verlässt zuerst den Skizzenmodus
    if (skizzeAktiv.peek()) return void skizzeVerlassen();
    const z = zustand.peek();
    if (z.auswahl.objekte.length || z.auswahl.teile.length) uebernehmen(tr("Auswahl aufheben"), { ...z, auswahl: { objekte: [], teile: [] } }, true);
  },
  "ansicht.alles": () => aktiveAnsicht2()?.alles(),
  "ansicht.aufAuswahl": aufAuswahl,
  "ansicht.vorne": () => aktiveAnsicht2()?.ansicht("vorne"),
  "ansicht.oben": () => aktiveAnsicht2()?.ansicht("oben"),
  "ansicht.rechts": () => aktiveAnsicht2()?.ansicht("rechts"),
  "ansicht.iso": () => aktiveAnsicht2()?.ansicht("iso"),
  "ansicht.leistungsHud": () => einstellen("leistungsHud", !einstellungen.peek().leistungsHud),
  "app.beenden": () => plattform.fenster("zu"),
  // App-Rahmen
  "datei.neu": startfensterZeigen,
  "datei.projekte": projekteZeigen,
  "datei.oeffnen": () => void projektOeffnenFragen(),
  "app.einstellungen": () => einstellungenZeigen("allgemein"),
  "app.plugins": () => einstellungenZeigen("plugins"), // Datei → Plugins … und die Suche (befehle/katalog.ts)
  "app.parameter": parameterZeigen, // Bearbeiten → Parameter … und die Suche (befehle/katalog.ts)
  "hilfe.zeigen": hilfeKontext, // 1.0: Hilfe-Fenster, bei laufendem Werkzeug dessen Eintrag (app/hilfe/zustand.ts)
  "hilfe.einfuehrung": () => tourStarten(),
  "ansicht.vollbild": () => rahmenPlattform.vollbild(),
  "ansicht.orthoPerspektive": () => einstellen("ortho", !einstellungen.peek().ortho),
  "ansicht.raster": () => einstellen("rasterZeigen", !einstellungen.peek().rasterZeigen),
  "ansicht.lineal": () => einstellen("linealZeigen", !einstellungen.peek().linealZeigen),
  "ansicht.masse": () => einstellen("masseZeigen", !einstellungen.peek().masseZeigen), // Etiketten am Objekt
  // H blendet die Auswahl aus (ein Schritt, Auswahl weg), Alt+H alles ein (ohne Schritt, wenn nichts verborgen)
  "ansicht.ausblenden": () => {
    const r = auswahlAusblenden(zustand.peek());
    if ("meldung" in r) meldung.value = { text: r.meldung, art: "info" };
    else uebernehmen(r.name, r.zustand);
  },
  "ansicht.allesEinblenden": () => {
    const r = allesEinblenden(zustand.peek());
    if (r) uebernehmen(r.name, r.zustand);
  },
  "ansicht.ebenen": () => einstellen("ebenenZeigen", !einstellungen.peek().ebenenZeigen),
  "ansicht.schnitt": () => void (schnitt.value = schnittEinAus(schnitt.peek(), schnittBereich.peek(), einstellungen.peek().raster)), // Schnittregler ein/aus
  "befehl.bestaetigen": bestaetigen,
  "befehl.abbrechen": abbrechen,
  "befehl.naechstesFeld": () => {
    const felder = felderJetzt();
    const i = felder.indexOf(document.activeElement as HTMLInputElement);
    felder[(i + 1) % Math.max(1, felder.length)]?.focus();
  },
  "befehl.achseX": () => anforderung.peek()?.achsen && antworten({ art: "achse", achse: "x" }),
  "befehl.achseY": () => anforderung.peek()?.achsen && antworten({ art: "achse", achse: "y" }),
  "befehl.achseZ": () => anforderung.peek()?.achsen && antworten({ art: "achse", achse: "z" }),
};

// Ziffern, Tab und Enter, die getippt werden, während ein Befehl kurz zwischen zwei Fragen rechnet (z. B. Ebene der
// angeklickten Fläche vom Kern holen): nicht verlieren und nicht als Tastenbefehl deuten („2“ wechselte sonst den
// Auswahl-Modus) – die nächste Frage mit Feldern übernimmt sie (Kopf.tsx, Felder)
let tippPuffer = "";
// Der Puffer gehört dem Befehlslauf, in dem getippt wurde: aktiv.value ist je Lauf ein neues Objekt, Ende = null
aktiv.subscribe(() => void (tippPuffer = ""));
// Liefert die Eingabe bis einschließlich zum ersten Enter; was danach getippt wurde, bleibt für die nächste Frage
export function tippPufferNehmen(): string {
  const i = tippPuffer.indexOf("\n");
  const p = i < 0 ? tippPuffer : tippPuffer.slice(0, i + 1);
  tippPuffer = i < 0 ? "" : tippPuffer.slice(i + 1);
  return p;
}

// Achstaste während einer Bewegung (Ziehen, G): x/y/z, auch mit Umschalt (fein) oder Strg (frei) – nie mit Alt.
// Nach der Beschriftung (e.key; auf QWERTZ liegt „z“ auf KeyY), e.code nur, wenn die Taste keinen Buchstaben liefert.
function achsTaste(e: KeyboardEvent): "x" | "y" | "z" | null {
  if (e.altKey) return null;
  const b = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : (/^Key([XYZ])$/.exec(e.code)?.[1]?.toLowerCase() ?? "");
  return b === "x" || b === "y" || b === "z" ? b : null;
}

// Zeichen für ein Zahlenfeld: Ziffer, Komma, Punkt, Minus. Bei einer Bewegung auch mit gehaltener Umschalttaste über
// e.code (Umschalt+7 ist sonst „/“) und Komma/Punkt-Taste bzw. Ziffernblock-Komma als Dezimalzeichen.
function zahlZeichen(e: KeyboardEvent, bewegung: boolean): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  if (/^[\d.,\-]$/.test(e.key)) return e.key;
  if (!bewegung) return null;
  const ziffer = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
  if (ziffer) return ziffer;
  return e.code === "NumpadDecimal" || e.code === "Comma" || e.code === "Period" ? "," : null;
}

const UNDO = new Set(["Strg+z", "Strg+y", "Strg+Umschalt+z"]);

// Zahlenmodus nach einem Klick auf einen Gizmo-Griff (Pfeil: transform.ziehen, Ring: transform.drehen, Würfel:
// transform.skalieren – jeweils ohne Punkte): nur eine Eingabe am Gizmo
const zahlenmodus = (f: Anforderung | null) => !!f && f.punkt === false && ZAHLENMODUS_IDS.has(aktiv.peek()?.id ?? "");

// Eine Aktion des App-Rahmens bzw. einen Befehl auslösen (Menü, Startfenster): wie die Taste dafür
export function aktionAusfuehren(id: string) {
  const a = AKTIONEN[id];
  if (a) a();
  else void nutzerStarten(id);
}
export const istAktion = (id: string) => Object.hasOwn(AKTIONEN, id);

export function tasteGedrueckt(e: KeyboardEvent) {
  // Menü, Startfenster, Nachfrage, „Über“: deren Tasten bedienen sie selbst; im Einstellungsfenster die mit Fokus darin
  const quelle = e.target as { closest?: (sel: string) => unknown } | null;
  if (rahmenModal() || quelle?.closest?.(".rahmen-fenster")) return;
  // Maustaste beim Ziehen gedrückt: kein Rückgängig/Wiederholen (Strg = frei, dann z für die Achse wäre sonst ein
  // Rückgängig, das den Zug abbricht und einen Schritt zurücknimmt). Die Achse übernimmt unten die Bewegung.
  const gedrueckt = !!aktiveAnsicht2()?.zugGedrueckt;
  if (sucheOffen.peek()) {
    // Die Suche hat ihre eigenen Tasten; was vor ihrem Fokus getippt wird, gehört trotzdem ins Suchfeld
    const feld = document.querySelector<HTMLInputElement>(".suche-eingabe");
    if (feld && document.activeElement !== feld) feld.focus();
    return;
  }
  // Die Hilfe-Taste (F1, Ebene global) gilt auch mit Fokus in einem Feld: Kontext-Hilfe zum laufenden Werkzeug
  const hilfeTaste = tasteAus(e);
  if (hilfeTaste && belegung.peek().some((b) => b.ebene === "global" && b.taste === hilfeTaste && b.befehl === "hilfe.zeigen")) {
    e.preventDefault();
    hilfeKontext();
    return;
  }
  if (imFremdenFeld(e) && e.key !== "Escape") return;
  const taste = tasteAus(e);
  if (!taste) return;
  // Escape schließt zuerst die Ausklappliste – der Befehl läuft weiter. Ferngesteuert ist keine Liste zu sehen
  // (Kopf.tsx): dann bricht schon das erste Esc ab, statt eine unsichtbare Liste zu schließen.
  if (taste === "Escape" && !ferngesteuert() && listeOffen() !== null) {
    e.preventDefault();
    e.stopPropagation();
    offeneListe.value = null;
    return;
  }
  // 1.1.1: Dasselbe für die Einstellungen (nicht modal). Mit Fokus darin schließt das Fenster selbst (Einstellungen.tsx);
  // der Fokus fällt aber heraus, sobald der gedrückte Knopf gesperrt wird („Nach Updates suchen“ während der Suche).
  if (taste === "Escape" && einstellungenOffen.peek() !== null && !aktiv.peek()) {
    e.preventDefault();
    einstellungenOffen.value = null;
    return;
  }
  if (taste === "Escape" && parameterOffen.peek() && !aktiv.peek()) {
    e.preventDefault();
    parameterOffen.value = false;
    return;
  }
  // 1.1: Das Hilfe-Fenster (nicht modal) schließt mit Esc auch ohne Fokus darin – solange kein Werkzeug läuft; sonst bricht
  // Esc zuerst das Werkzeug ab und die Hilfe bleibt daneben offen. Vor dem Aufheben der Auswahl und dem Skizzenmodus.
  if (taste === "Escape" && hilfeOffen.peek() && !aktiv.peek()) {
    e.preventDefault();
    hilfeSchliessen();
    return;
  }
  // Esc ist Weiterarbeiten: eine stehende Meldung (auch ein Fehler) geht weg – mit dem Abbrechen bzw. Auswahl-Aufheben
  if (taste === "Escape") (meldungAufraeumen(), startWunsch++); // auch ein Klick, der noch auf die Berechnung wartet
  // Strich beim Trimmen: Esc verwirft nur den Strich, der Befehl läuft weiter
  if (taste === "Escape" && strichAbbrechen()) {
    e.preventDefault();
    return;
  }
  // Ferngesteuert: der Nutzer kann nur abbrechen (Vorrang für den Nutzer), alles andere ginge am Client vorbei
  // in den Befehl oder in den Verlauf (Strg+Z bräche ihn still ab). Auch der Browser darf mit der Taste nichts
  // tun: Enter/Leertaste lösten sonst den Knopf aus, der nach einem Mausklick noch den Fokus hat (Werkzeug,
  // ↶ Rückgängig) – der Fernbefehl bräche sonst mit neuer_befehl ab.
  if (ferngesteuert()) {
    e.preventDefault();
    if (taste === "Escape") abbrechen("nutzer");
    return;
  }
  const f = anforderung.peek();
  const bewegung = !!f?.zugEbene;
  // Bewegung (und Zahlenmodus am Pfeil): x/y/z sperren bzw. wechseln die Achse – auch mit Umschalt/Strg (Strg+Z ist
  // dann die Z-Achse, kein Rückgängig) und auch, wenn schon ein Feld den Fokus hat (Buchstaben sind dort keine Zahl)
  const achse = (bewegung || zahlenmodus(f)) && f?.achsen ? achsTaste(e) : null;
  if (achse) {
    e.preventDefault();
    e.stopPropagation();
    antworten({ art: "achse", achse });
    return;
  }
  if (gedrueckt && UNDO.has(taste)) {
    e.preventDefault();
    return;
  }
  if (!aktiv.peek()) tippPuffer = "";
  else if (!f && !e.ctrlKey && !e.altKey && !e.metaKey && (/^[\d.,\-]$/.test(e.key) || e.key === "Tab" || e.key === "Enter")) {
    e.preventDefault();
    tippPuffer += e.key === "Tab" ? "\t" : e.key === "Enter" ? "\n" : e.key;
    return;
  }
  const felder = felderJetzt();
  const imFeld = felder.includes(document.activeElement as HTMLInputElement);
  const zeichen = f && f.felder.length ? zahlZeichen(e, bewegung) : null;
  // Zahl tippen: ab ins Feld (Plasticity: während jedes Ziehens Zahl tippen) – das erste bzw. das der dominanten Achse
  if (f && zeichen && felder.length && !imFeld) {
    e.preventDefault();
    const ziel = felder[Math.min(felder.length - 1, Math.max(0, f.feldStart?.() ?? 0))];
    ziel.focus();
    ziel.value = zeichen;
    // Der Fokus markiert den Startwert (Kopf.tsx). Gleicht die Ziffer ihm („1“ in „1“), ändert value nichts, und die
    // Markierung bliebe stehen – das nächste Zeichen ersetzte die Ziffer („1,5“ würde „,5“). Cursor ans Ende.
    ziel.setSelectionRange?.(zeichen.length, zeichen.length);
    ziel.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  // Im Feld mit gehaltener Umschalttaste (Präzision beim Ziehen): die Ziffer statt des Sonderzeichens einsetzen
  if (bewegung && imFeld && zeichen && zeichen !== e.key) {
    e.preventDefault();
    const el = document.activeElement as HTMLInputElement;
    el.setRangeText(zeichen, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  // Zahlenmodus am Pfeil: Buchstaben-Tasten der Ansicht (g, d, r, Umschalt+D …) lösen ihn ab und starten ihren Befehl,
  // auch mit Fokus im Feld – ein versehentlicher Pfeil-Klick sperrt so keine Tasten. Bearbeitungstasten (Entf, Pos1,
  // Pfeile, Rücktaste) und Ziffern bleiben beim Feld, Enter/Esc/Tab/x/y/z beim Befehl.
  if (zahlenmodus(f) && /^(Umschalt\+)?[a-z]$/.test(taste) && !nachschlagen(belegung.peek(), taste, true)) {
    const ansichtId = nachschlagen(belegung.peek(), taste, false);
    if (ansichtId) {
      e.preventDefault();
      const a = AKTIONEN[ansichtId];
      if (a) {
        abbrechen("nutzer");
        a();
      } else void nutzerStarten(ansichtId);
      return;
    }
  }
  // Optionen und Gruppen des laufenden Befehls (Boolean: V/A/S, Bohrung: G/Umschalt+G …) haben Vorrang vor
  // der Belegung – nur ohne Feldfokus, im Feld gehört jede Taste dem Feld
  const ziel = f && !imFeld ? optionsTasten(f).get(taste) : undefined;
  if (ziel) {
    e.preventDefault();
    antworten({ art: "wahl", ...ziel });
    return;
  }
  // Im Feld: Tab/Enter/Escape gehören dem Befehl, alles andere dem Feld
  if (imFeld && !["Tab", "Enter", "Escape", "Umschalt+Tab"].includes(taste)) return; // sprache: fest
  if (taste === "Umschalt+Tab" && aktiv.peek()) {
    e.preventDefault();
    const i = felder.indexOf(document.activeElement as HTMLInputElement);
    felder[(i - 1 + felder.length) % Math.max(1, felder.length)]?.focus();
    return;
  }
  const id = nachschlagen(belegung.peek(), taste, !!aktiv.peek());
  if (!id) return;
  e.preventDefault();
  // Befehls-Undo: bietet die Frage eine Rückgängig-Wahl an (Bohrung: letztes Loch weg), nimmt
  // Strg+Z nur diesen Schritt im Befehl zurück, statt den Befehl abzubrechen
  const zurueck = id === "bearbeiten.rueckgaengig" ? rueckgaengigAntwort(f) : null;
  if (zurueck) return void antworten(zurueck);
  const a = AKTIONEN[id];
  if (a) a();
  else void nutzerStarten(id);
}
