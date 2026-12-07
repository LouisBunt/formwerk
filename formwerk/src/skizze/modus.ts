// Skizzenmodus: Signal `skizzeAktiv` (Id der offenen Skizze oder null), Betreten und Verlassen, die Ziel-Skizze
// eines Zeichenwerkzeugs und das Übernehmen neuer Elemente.
//
// - Betreten: ein Zeichenwerkzeug legt mit dem ersten Klick die Ebene fest (Fläche, Konstruktionsebene, Zeichenebene);
//   aktiv wird die sichtbare, nicht verwaiste Skizze gleicher Ebene und gleichen Bezugs, sonst entsteht „Skizze N“ im
//   Schritt ihres ersten Elements. Oder Doppelklick auf ein Element bzw. die Outliner-Zeile.
// - Im Modus: Elemente der aktiven Skizze vorn, Auswahl wählt Elemente (Teilauswahl art „element“, tag = Nummer), Entf
//   löscht sie, Ziehen bewegt Punkte (Löser `ziehen`).
// - Verlassen: Esc ohne laufenden Befehl, Chip „Fertig“, Doppelklick ins Leere, ein Befehl außerhalb von Skizzen; die
//   Skizze verschwindet, wenn sie gelöscht wird oder ihr letztes Element weg ist.

import { computed, effect, signal } from "@preact/signals";
import type { Ebene, Vec3 } from "../kern2/protokoll.ts";
import { ebenenSchluessel } from "../app/regionen.ts";
import { zustand } from "../app/zustand.ts";
import { aktiv, type Kontext } from "../befehle/rahmen.ts";
import { lageAus, versetzteEbene } from "../szene/ebenen.ts";
import { type Auswahl, mitObjekt, neueId, ohneObjekte, type Szene, type Teilauswahl } from "../szene/szene.ts";
import { autoBedingungen, type FangHinweis } from "./bedingungen.ts";
import { loeserLaden, type SkizzenModell, skizzenStatus, statusText, statusTextAlltag } from "./modell.ts";
import { gleicherBezug, loeschen, neueSkizze, type SkizzenBezug, type SkizzenObjekt, skizzeFuer, type UV, uvVon } from "./skizze.ts";
import { tr } from "../sprache/sprache.ts";

export const skizzeAktiv = signal<string | null>(null);
// Neu gelöster Status ändert sich nur mit dem Modell; die Statusleiste liest ihn hierüber
export const skizzenStand = signal(0); // zählt hoch, wenn der Löser nachträglich geladen wurde

// Verschwindet die aktive Skizze (gelöscht, Undo vor ihr erstes Element, letzte Linie weggetrimmt): Modus aus
let beobachtet = false;
export function skizzeBetreten(id: string) {
  if (!beobachtet) {
    beobachtet = true;
    effect(() => {
      const a = skizzeAktiv.value;
      if (a && zustand.value.szene.objekte.get(a)?.art !== "skizze") skizzeAktiv.value = null;
    });
  }
  skizzeAktiv.value = id;
}
export function skizzeVerlassen() {
  skizzeAktiv.value = null;
}

// Aktive Skizze in einer Szene (nur, wenn es sie noch gibt)
export function aktiveSkizze(s: Szene): SkizzenObjekt | undefined {
  const id = skizzeAktiv.peek();
  const o = id ? s.objekte.get(id) : undefined;
  return o?.art === "skizze" ? o : undefined;
}

// Sperre (Objekt `gesperrt`): eine gesperrte Skizze ändert kein Befehl – auch nicht im Skizzenmodus. Lesen, Messen
// (m), Auswählen und Öffnen gehen weiter; Zeichnen, Trimmen, Bedingungen, Maße, Ecken, Versatz, Ziehen und Entf
// melden das hier.
export const sperrText = (o: { name: string }) => tr`„${o.name}“ ist gesperrt – Lesen, Messen und Auswählen gehen, Ändern erst nach dem Entsperren`;
export function aenderbar<T extends { name: string; gesperrt: boolean }>(o: T): T {
  if (o.gesperrt) throw Object.assign(new Error(sperrText(o)), { code: "verboten" });
  return o;
}

// Chip und Statusleiste: „Skizze 2“ · „3 Freiheitsgrade“
// `status` ist der Text der Werkstatt (und des Fern-Protokolls), `alltag` der für „Geführt“
export function skizzenZeile(o: SkizzenObjekt): { name: string; status: string; alltag: string } {
  const s = skizzenStatus(o.modell);
  return { name: o.name, status: statusText(s), alltag: statusTextAlltag(s) };
}

// ── Ziel eines Zeichenwerkzeugs ─────────────────────────────────────────────────────────────────────────────────
export interface SkizzenZiel {
  ebene: Ebene; // in ihr wird gezeichnet (Rahmen der Skizze: u = xRichtung, v = n × x)
  bezug?: SkizzenBezug;
  skizze?: string; // vorhandene Skizze dieser Ebene
}

// Aus dem ersten Klick: getroffene ebene Körperfläche (objekt + tag, `e` ihre Ebene) → Bezug „flaeche“, der Rahmen wird
// wie bei Konstruktionsebenen abgeleitet (er folgt dem Körper); Konstruktionsebene → Bezug „ebene“; sonst frei in `e`.
// Eine vorhandene Skizze gleicher Ebene und gleichen Bezugs gibt ihren Rahmen vor.
export function zielFuer(s: Szene, e: Ebene, treffer?: { objekt?: string; tag?: number }): SkizzenZiel {
  const o = treffer?.objekt ? s.objekte.get(treffer.objekt) : undefined;
  let ebene = e;
  let bezug: SkizzenBezug | undefined;
  if (o?.art === "koerper" && treffer?.tag !== undefined) {
    bezug = { art: "flaeche", ziele: [{ objekt: o.id, tag: treffer.tag }], versatz: 0 };
    ebene = versetzteEbene(e, 0, lageAus(o.platzierung));
  } else if (o?.art === "ebene") bezug = { art: "ebene", ziele: [{ objekt: o.id }], versatz: 0 };
  else if (o?.art === "skizze") {
    // Klick auf ein Element einer Skizze: in dieser Skizze weiter
    if (ebenenSchluessel(o.ebene) === ebenenSchluessel(e)) {
      aenderbar(o);
      return { ebene: o.ebene, ...(o.bezug && { bezug: o.bezug }), skizze: o.id };
    }
  }
  // Im Modus einer gesperrten Skizze dieser Ebene entsteht nicht still eine zweite – die Sperre meldet sich
  const offen = aktiveSkizze(s);
  if (offen?.gesperrt && ebenenSchluessel(offen.ebene) === ebenenSchluessel(ebene) && gleicherBezug(offen.bezug, bezug)) aenderbar(offen);
  const da = skizzeFuer(s, ebene, bezug, skizzeAktiv.peek());
  if (da) return { ebene: da.ebene, ...(da.bezug && { bezug: da.bezug }), skizze: da.id };
  return { ebene, ...(bezug && { bezug }) };
}

// Neue Elemente in die Ziel-Skizze übernehmen (eine Skizze entsteht im Schritt ihres ersten Elements) und den Modus
// betreten. `bauen` bekommt das Modell und liefert das neue samt den neuen Elementen.
// danach die automatischen Bedingungen aus Lage und Fang (`hinweise`: die geklickten Punkte samt Fang-Quelle).
export function inSkizzeUebernehmen(k: Kontext, ziel: SkizzenZiel, schritt: string, bauen: (m: SkizzenModell) => { modell: SkizzenModell; elemente: number[] }, hinweise: readonly FangHinweis[] = []): SkizzenObjekt {
  const z = k.zustand();
  const da = ziel.skizze ? z.szene.objekte.get(ziel.skizze) : undefined;
  // inzwischen gesperrt (zwischen erstem und letztem Klick): nichts übernehmen
  const alt = da?.art === "skizze" ? aenderbar(da) : neueSkizze(z.szene, neueId("s"), ziel.ebene, ziel.bezug);
  const r = bauen(alt.modell);
  const o: SkizzenObjekt = { ...alt, modell: autoBedingungen(alt.modell, r.modell, r.elemente, hinweise) };
  const auswahl: Auswahl = { objekte: [o.id], teile: r.elemente.map((n): Teilauswahl => ({ objekt: o.id, art: "element", tag: n })) };
  k.uebernehmen(schritt, { szene: mitObjekt(z.szene, o), auswahl });
  if (k.quelle === "nutzer") skizzeBetreten(o.id);
  return o;
}

// Punkt in Ebenenkoordinaten der Ziel-Skizze
export const uvIn = (ziel: SkizzenZiel, p: Vec3): UV => uvVon(ziel.ebene, p);

// Gewählte Elemente der Skizze löschen (samt ihren Bedingungen, Maßen und Punkten); mit dem letzten Element
// verschwindet die Skizze im selben Schritt. null: nichts gewählt
export function elementeLoeschen(s: Szene, a: Auswahl, id: string): { szene: Szene; auswahl: Auswahl; name: string } | null {
  const o = s.objekte.get(id);
  if (o?.art !== "skizze") return null;
  aenderbar(o);
  const ns = a.teile.filter((t) => t.objekt === id && t.art === "element").map((t) => t.tag);
  const elemente = ns.filter((n) => o.modell.elemente.some((e) => e.n === n));
  const bedingungen = ns.filter((n) => o.modell.bedingungen.some((b) => b.n === n) || o.modell.masse.some((m) => m.n === n));
  if (!elemente.length && !bedingungen.length) return null;
  const r = loeschen(o.modell, elemente, bedingungen);
  const auswahl: Auswahl = { objekte: a.objekte.filter((x) => x !== id || r.modell.elemente.length > 0), teile: a.teile.filter((t) => t.objekt !== id) };
  const name = elemente.length ? tr`${elemente.length} Skizzenelement${elemente.length === 1 ? "" : "e"} gelöscht` : bedingungen.length === 1 ? tr("Bedingung gelöscht") : tr`${bedingungen.length} Bedingungen gelöscht`;
  if (!r.modell.elemente.length) return { szene: ohneObjekte(s, [id]), auswahl, name };
  return { szene: mitObjekt(s, { ...o, modell: r.modell }), auswahl, name };
}

// Für die Oberfläche: aktive Skizze samt Zeile (berechnet aus Szene und Signal)
export function aktiveSkizzeSignal(szene: () => Szene) {
  return computed(() => {
    void skizzenStand.value;
    const id = skizzeAktiv.value;
    const o = id ? szene().objekte.get(id) : undefined;
    return o?.art === "skizze" ? { id: o.id, ...skizzenZeile(o) } : null;
  });
}

// Oberfläche: Chip „Skizze 2 · Fertig (Esc)“ und Statusleiste „Skizze 2 · 3 Freiheitsgrade“ (null ohne Skizzenmodus)
export const aktiveSkizzeZeile = aktiveSkizzeSignal(() => zustand.value.szene);

// App-Start: Löser laden (danach zeigen Statusleiste und Farben den Status) und den Modus verlassen, sobald ein Befehl
// außerhalb von Skizzen startet (Hochziehen, Bohrung …; die Regionen der Skizze bleiben pickbar)
const IM_MODUS = (id: string) => id.startsWith("kurven.") || id.startsWith("skizze.") || id.startsWith("ansicht.") || id.startsWith("auswahl.") || ["bearbeiten.loeschen", "bearbeiten.rueckgaengig", "bearbeiten.wiederholen", "befehle.suchen", "messen.abstand", "messen.mass"].includes(id);

// Im Skizzenmodus leiten b/c/o weiter: Rundung/Fase → Ecke, Push/Pull → Kurvenversatz
const UMLEITUNG: Readonly<Record<string, { id: string; parameter?: unknown }>> = {
  "bearbeiten.rundung": { id: "kurven.ecke", parameter: { art: "rundung" } },
  "bearbeiten.fase": { id: "kurven.ecke", parameter: { art: "fase" } },
  "bearbeiten.versatz": { id: "kurven.versatz" },
  "transform.spiegeln": { id: "skizze.spiegeln" },
  "transform.muster": { id: "skizze.muster" },
};
export function skizzenUmleitung(id: string): { id: string; parameter?: unknown } | null {
  return skizzeAktiv.peek() && zustand.peek().szene.objekte.get(skizzeAktiv.peek()!)?.art === "skizze" ? (UMLEITUNG[id] ?? null) : null;
}
let gestartet = false;
export function skizzenStarten() {
  if (gestartet) return;
  gestartet = true;
  void loeserLaden().then((ok) => ok && skizzenStand.value++);
  effect(() => {
    const b = aktiv.value;
    if (b && skizzeAktiv.peek() && !IM_MODUS(b.id)) skizzeAktiv.value = null;
  });
}
