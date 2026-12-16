// Snapshot-Undo: jede Aktion legt eine Momentaufnahme {Szene, Auswahl} ab.
// Begrenzt nach Schritten UND nach Speicher (Bytes der Shapes und Netze, die nur noch das Undo festhält).
// `lebendeHandles()` speist die Aufräum-Runde des Kerns (Markieren-und-Aufräumen je Epoche).
//
// Additiv: Jeder Eintrag weiß, wer ihn gemacht hat (der Nutzer oder die Fernsteuerung, mit Client), wann, und
// welchen Stand er hatte. Marken halten eine Stelle fest – Zustand, Undo- und Redo-Liste –, damit ein Stapel genau
// dorthin zurück kann (zuruecksetzen) oder seine Schritte zu EINEM Eintrag zusammenfasst (zusammenfassen, die
// Zwischenstände bleiben als `teil`). Eine offene Marke pinnt ihre Momentaufnahmen: lebendeHandles() zählt sie mit,
// und kuerzen() schneidet nie hinter sie.

import type { Handle } from "../kern2/protokoll.ts";
import { handlesVon, type NetzDaten, netzBytes, netzeVon, type Zustand } from "./szene.ts";
import { tr } from "../sprache/sprache.ts";
import {
  deltaSpeicherBytes,
  LEERES_NETZ,
  type ZustandDelta,
  zustandKomprimieren,
  zustandMaterialisieren,
} from "../freiform/delta.ts";

export type SchrittQuelle = "nutzer" | "fern";
// Wer einen Schritt gemacht hat: der Nutzer in der Oberfläche oder ein Fern-Client („formwerk-mcp/claude-code“ …)
export interface Herkunft {
  quelle: SchrittQuelle;
  client?: string;
}
// Zwischenstand eines zusammengefassten Schritts (Stapel): Name des Teilschritts und der Zustand danach
export interface Teilschritt {
  readonly name: string;
  readonly zustand: Zustand;
}

export interface Eintrag {
  name: string; // „Hochziehen“, „Rundung 2 mm“ … für Menü und Statusleiste
  zustand: Zustand;
  nurAuswahl: boolean;
  nr: number; // Nummer des Geometrie-Schritts auf dem Chip der Verlaufsleiste: 0 = Start, dann 1, 2 … Auswahl-Einträge tragen die
  // Nummer des Schritts davor; bleibt beim Kürzen und beim Ersetzen
  // Additiv für die Fernsteuerung (fehlen bei Einträgen ohne Angabe, z. B. „Start“)
  quelle?: SchrittQuelle;
  client?: string;
  zeit?: number; // Date.now() beim Anlegen
  stand?: number; // Stand nach dem Schritt (app/zustand.ts); setzt standMerken()
  teil?: readonly Teilschritt[];
  // 1.6 (intern): speicherschonendes Vertex-Delta relativ zum benachbarten Zustand Richtung `jetzt`
  delta?: ZustandDelta;
}
export type SchrittMeta = Pick<Eintrag, "quelle" | "client" | "zeit" | "stand">;

// Die Schritte für die Verlaufsleiste: alle Einträge von alt nach neu, der aktuelle steht an Index `jetzt`;
// `gekuerzt` zählt die ältesten Einträge, die das Kürzen schon verworfen hat
export interface VerlaufSchritte {
  liste: { name: string; nurAuswahl: boolean; nr: number }[];
  jetzt: number;
  gekuerzt: number;
  epoche: number;
}

export interface Grenzen {
  schritte: number;
  bytes: number;
  groesse?: (h: Handle) => number; // Speicher eines Shapes (vom Kern geschätzt); ohne: Shapes zählen nicht
  // Netze (Netzkörper) zählen immer – ihre Größe steht fest
}

// Eine festgehaltene Stelle im Verlauf. `anker` ist der Eintrag, der beim Setzen aktuell war; die Listen
// sind Kopien – so stellt zuruecksetzen auch Redo wieder her, selbst wenn kuerzen() vorne inzwischen etwas abschnitt.
export interface Marke {
  readonly id: string;
  readonly name?: string;
  readonly anker: Eintrag;
  readonly zurueck: readonly Eintrag[];
  readonly vor: readonly Eintrag[];
  readonly bis: number; // verfällt (Date.now()); Infinity: bis markeLoesen
}

let markenNr = 0;
// Zwischenstände (teil) behalten nur die jüngsten zusammengefassten Einträge – sonst hielte jeder alte Stapel all
// seine Zwischen-Shapes fest (sie zählen nicht in die Bytes-Grenze, wenn der Kern keine Größen schätzt)
export const TEIL_EINTRAEGE_MAX = 10;

export class Verlauf {
  private zurueck: Eintrag[] = [];
  private vor: Eintrag[] = [];
  private jetzt: Eintrag;
  private grenzen: Grenzen;
  private naechsteNr = 1;
  private gekuerzt = 0;
  private marken = new Map<string, Marke>();
  epoche = 0; // zählt jede Änderung – Auslöser für Aufräumen und Neuzeichnen

  constructor(start: Zustand, grenzen: Partial<Grenzen> = {}) {
    this.jetzt = { name: tr("Start"), zustand: start, nurAuswahl: false, nr: 0 };
    this.grenzen = { schritte: 200, bytes: 512 * 2 ** 20, ...grenzen };
  }

  // Verlauf aus gespeicherten Einträgen (Verlauf im Projekt, szene/verlauf-datei.ts): `aktuell` ist der jetzige
  static ausEintraegen(eintraege: readonly Eintrag[], aktuell: number, grenzen: Partial<Grenzen> = {}): Verlauf {
    const v = new Verlauf(eintraege[aktuell]!.zustand, grenzen);
    v.zurueck = eintraege.slice(0, aktuell);
    v.jetzt = eintraege[aktuell]!;
    v.vor = eintraege.slice(aktuell + 1).reverse(); // vor: der nächste Redo-Schritt steht hinten
    v.nummerieren(0);
    return v;
  }

  // Chip-Nummern neu vergeben: Start 0, jeder Geometrie-Schritt +1, Auswahl-Einträge tragen die Nummer davor.
  // Nach dem Laden aus der Projektdatei (die Einträge dort tragen keine Nummer) und nach dem Zusammenfassen.
  private nummerieren(basis?: number): void {
    const alle = [...this.zurueck, this.jetzt, ...[...this.vor].reverse()];
    let nr = basis ?? alle[0]!.nr;
    alle.forEach((e, i) => {
      if (i > 0 && !e.nurAuswahl) nr++;
      e.nr = nr;
    });
    this.naechsteNr = nr + 1;
  }

  get zustand(): Zustand {
    return this.jetzt.zustand;
  }
  get kannZurueck() {
    return this.zurueck.length > 0;
  }
  get kannVor() {
    return this.vor.length > 0;
  }
  get naechsterZurueck() {
    return this.kannZurueck ? this.jetzt.name : null;
  }
  get naechsterVor() {
    return this.vor.at(-1)?.name ?? null;
  }

  private eintragKomprimieren(e: Eintrag, basis: Zustand): Eintrag {
    if (e.delta || this.istAnker(e)) return e;
    const d = zustandKomprimieren(e.zustand, basis);
    return d ? { ...e, zustand: d.schablone, delta: d } : e;
  }

  private eintragMaterialisieren(e: Eintrag, basis: Zustand): Eintrag {
    if (!e.delta) return e;
    const { delta, ...rest } = e;
    return { ...rest, zustand: zustandMaterialisieren(delta, basis) };
  }

  private alleMaterialisiert(): Eintrag[] {
    const zMat: Eintrag[] = new Array(this.zurueck.length);
    let basis = this.jetzt.zustand;
    for (let i = this.zurueck.length - 1; i >= 0; i--) {
      const m = this.eintragMaterialisieren(this.zurueck[i]!, basis);
      zMat[i] = m;
      basis = m.zustand;
    }
    const vMat: Eintrag[] = [];
    basis = this.jetzt.zustand;
    for (let i = this.vor.length - 1; i >= 0; i--) {
      const m = this.eintragMaterialisieren(this.vor[i]!, basis);
      vMat.push(m);
      basis = m.zustand;
    }
    return [...zMat, this.jetzt, ...vMat];
  }

  // Alle Einträge in zeitlicher Reihenfolge (ältester zuerst) und die Stelle des jetzigen – zum Lesen (Fern
  // verlauf.liste, Verlauf im Projekt); die Einträge selbst nicht verändern
  eintraege(): { eintraege: readonly Eintrag[]; aktuell: number } {
    return { eintraege: this.alleMaterialisiert(), aktuell: this.zurueck.length };
  }

  // Stand nach einer Änderung merken (app/zustand.ts spiegeln): nur beim ersten Mal – Undo/Redo zeigen wieder den alten
  standMerken(stand: number): void {
    this.jetzt.stand ??= stand;
  }

  // Neue Aktion. Reine Auswahländerungen hintereinander werden zu einem Schritt zusammengefasst –
  // sonst bräuchte man nach zehn Klicks zehnmal Strg+Z, bis die Geometrie zurückgeht. Nie in den Anker einer offenen
  // Marke hinein: der muss erhalten bleiben – und nur bei gleicher Herkunft: wählt die Fernsteuerung nach dem Nutzer, bleibt
  // sein Auswahl-Schritt seiner (sonst sähe ein Stapel ihn nicht und setzte über ihn hinweg zurück).
  ausfuehren(name: string, neu: Zustand, nurAuswahl = false, meta: SchrittMeta = {}) {
    if (neu === this.jetzt.zustand) return;
    const gleicheHerkunft = this.jetzt.quelle === meta.quelle && this.jetzt.client === meta.client;
    if (nurAuswahl && this.jetzt.nurAuswahl && this.zurueck.length > 0 && gleicheHerkunft && !this.istAnker(this.jetzt)) {
      this.jetzt = { name, zustand: neu, nurAuswahl, nr: this.jetzt.nr, ...meta };
    } else {
      this.zurueck.push(this.eintragKomprimieren(this.jetzt, neu));
      this.jetzt = { name, zustand: neu, nurAuswahl, nr: nurAuswahl ? this.jetzt.nr : this.naechsteNr++, ...meta };
    }
    this.vor = [];
    this.epoche++;
    this.kuerzen();
  }

  // Den aktuellen Schritt ersetzen statt einen neuen anzulegen (Umschalt+D = Duplizieren + Verschieben als
  // EIN Undo-Schritt, Nachjustieren; „Parameter ändern“ direkt nach einem Erzeuger ersetzt dessen Schritt wie
  // Blenders „Adjust Last Operation“). Der Start wird nie ersetzt – vor dem ersten Schritt entsteht ein neuer; der
  // Anker einer offenen Marke ebenso wenig.
  ersetzen(name: string, neu: Zustand, meta: SchrittMeta = {}) {
    if (this.zurueck.length === 0 || this.istAnker(this.jetzt)) return this.ausfuehren(name, neu, false, meta);
    if (neu === this.jetzt.zustand && name === this.jetzt.name && !this.jetzt.nurAuswahl) return;
    const oben = this.zurueck[this.zurueck.length - 1]!;
    if (oben.delta) {
      const mat = this.eintragMaterialisieren(oben, this.jetzt.zustand);
      this.zurueck[this.zurueck.length - 1] = this.eintragKomprimieren(mat, neu);
    }
    this.jetzt = { name, zustand: neu, nurAuswahl: false, nr: this.jetzt.nurAuswahl ? this.naechsteNr++ : this.jetzt.nr, ...meta };
    this.vor = [];
    this.epoche++;
    this.kuerzen();
  }

  // Alle Schritte für die Verlaufsleiste: von alt nach neu, `jetzt` ist der Index des aktuellen Stands
  schritte(): VerlaufSchritte {
    const liste = [...this.zurueck, this.jetzt, ...this.vor.slice().reverse()].map((e) => ({ name: e.name, nurAuswahl: e.nurAuswahl, nr: e.nr }));
    return { liste, jetzt: this.zurueck.length, gekuerzt: this.gekuerzt, epoche: this.epoche };
  }

  // Zurückspulen: springt in EINEM Zug zum Eintrag `index` von schritte().liste – wie so viele Rückgängig oder
  // Wiederholen, aber mit einer einzigen Epoche und O(1) Spitzen-Speicher (ohne alle Deltas gleichzeitig zu materialisieren).
  springen(index: number): boolean {
    const n = this.zurueck.length + 1 + this.vor.length;
    if (!Number.isInteger(index) || index < 0 || index >= n || index === this.zurueck.length) return false;
    while (this.zurueck.length > index) {
      const e = this.zurueck.pop()!;
      const altJetzt = this.jetzt;
      const neuJetzt = this.eintragMaterialisieren(e, altJetzt.zustand);
      this.vor.push(this.eintragKomprimieren(altJetzt, neuJetzt.zustand));
      this.jetzt = neuJetzt;
    }
    while (this.zurueck.length < index) {
      const e = this.vor.pop()!;
      const altJetzt = this.jetzt;
      const neuJetzt = this.eintragMaterialisieren(e, altJetzt.zustand);
      this.zurueck.push(this.eintragKomprimieren(altJetzt, neuJetzt.zustand));
      this.jetzt = neuJetzt;
    }
    this.epoche++;
    return true;
  }

  rueckgaengig(): boolean {
    const e = this.zurueck.pop();
    if (!e) return false;
    const altJetzt = this.jetzt;
    const neuJetzt = this.eintragMaterialisieren(e, altJetzt.zustand);
    this.vor.push(this.eintragKomprimieren(altJetzt, neuJetzt.zustand));
    this.jetzt = neuJetzt; // Momentaufnahmen sind in sich stimmig (Auswahl passt zur Szene) – unverändert zurück
    this.epoche++;
    return true;
  }

  wiederholen(): boolean {
    const e = this.vor.pop();
    if (!e) return false;
    const altJetzt = this.jetzt;
    const neuJetzt = this.eintragMaterialisieren(e, altJetzt.zustand);
    this.zurueck.push(this.eintragKomprimieren(altJetzt, neuJetzt.zustand));
    this.jetzt = neuJetzt;
    this.epoche++;
    return true;
  }

  // ── Marken ─────────────────────────────────────────────────────────────────────────────────────

  // Hält die jetzige Stelle fest. dauerMs: verfällt danach (Fern verlauf.marke: 10 min); ohne bis markeLoesen.
  markeSetzen(o: { name?: string; dauerMs?: number } = {}): Marke {
    const m: Marke = {
      id: `m${(++markenNr).toString(36)}${Date.now().toString(36).slice(-4)}`,
      ...(o.name !== undefined && { name: o.name }),
      anker: this.jetzt,
      zurueck: [...this.zurueck],
      vor: [...this.vor],
      bis: o.dauerMs === undefined ? Infinity : Date.now() + o.dauerMs,
    };
    this.marken.set(m.id, m);
    return m;
  }

  // Offene Marke über ihre Id (verfallene fallen dabei weg)
  marke(id: string): Marke | undefined {
    this.verfallen();
    return this.marken.get(id);
  }
  markeLoesen(m: Marke | string): void {
    this.marken.delete(typeof m === "string" ? m : m.id);
  }

  // Die Einträge nach der Marke bis einschließlich des jetzigen – null, wenn die Marke nicht mehr auf dem Weg liegt
  // (zurückgenommen bis vor sie, oder sie gehört nicht zu diesem Verlauf)
  seitMarke(m: Marke): Eintrag[] | null {
    if (m.anker === this.jetzt) return [];
    const i = this.zurueck.indexOf(m.anker);
    if (i < 0) return null;
    const roh = this.zurueck.slice(i + 1);
    const mat: Eintrag[] = new Array(roh.length);
    let basis = this.jetzt.zustand;
    for (let j = roh.length - 1; j >= 0; j--) {
      const e = this.eintragMaterialisieren(roh[j]!, basis);
      mat[j] = e;
      basis = e.zustand;
    }
    return [...mat, this.jetzt];
  }

  // Genau zurück zur Marke: Zustand, Undo- und Redo-Liste wie beim Setzen. false: Marke gehört nicht hierher.
  zuruecksetzen(m: Marke): boolean {
    if (this.marken.get(m.id) !== m) return false;
    this.zurueck = [...m.zurueck];
    this.jetzt = m.anker;
    this.vor = [...m.vor];
    this.epoche++;
    return true;
  }

  // Die Schritte nach der Marke zu EINEM Eintrag zusammenfassen (Name, Herkunft); ihre Zwischenstände bleiben als
  // `teil` (verschachtelte Teile werden flach). false: nichts dazugekommen oder Marke nicht auf dem Weg.
  zusammenfassen(m: Marke, name: string, meta: SchrittMeta = {}): boolean {
    const spaeter = this.seitMarke(m);
    if (!spaeter?.length) return false;
    const teil = spaeter.flatMap((e) => (e.teil?.length ? e.teil : [{ name: e.name, zustand: e.zustand }]));
    const i = this.zurueck.indexOf(m.anker);
    this.zurueck = this.zurueck.slice(0, i + 1);
    this.jetzt = { name, zustand: this.jetzt.zustand, nurAuswahl: spaeter.every((e) => e.nurAuswahl), nr: 0, ...meta, teil };
    this.vor = [];
    this.nummerieren();
    // ältere Zwischenstände loslassen (siehe TEIL_EINTRAEGE_MAX)
    let mitTeil = 1;
    for (let j = this.zurueck.length - 1; j >= 0; j--) {
      const e = this.zurueck[j]!;
      if (!e.teil) continue;
      if (++mitTeil > TEIL_EINTRAEGE_MAX) delete e.teil;
    }
    this.epoche++;
    return true;
  }

  private verfallen(): void {
    const jetzt = Date.now();
    for (const [id, m] of this.marken) if (m.bis < jetzt) this.marken.delete(id);
  }
  private aktiveMarken(): Marke[] {
    this.verfallen();
    return [...this.marken.values()];
  }
  private istAnker(e: Eintrag): boolean {
    return this.aktiveMarken().some((m) => m.anker === e);
  }

  // Alle Handles, die Szene, Undo oder Redo noch brauchen (+ Extras wie Zwischenablage, laufende Vorschau) – dazu
  // die Momentaufnahmen offener Marken und die Zwischenstände zusammengefasster Schritte
  lebendeHandles(extra: Iterable<Handle> = []): Handle[] {
    const s = new Set<Handle>(extra);
    const eintraege = new Set<Eintrag>([...this.zurueck, this.jetzt, ...this.vor]);
    for (const m of this.aktiveMarken()) for (const e of [...m.zurueck, m.anker, ...m.vor]) eintraege.add(e);
    for (const e of eintraege) {
      for (const h of handlesVon(e.zustand.szene)) s.add(h);
      for (const t of e.teil ?? []) for (const h of handlesVon(t.zustand.szene)) s.add(h);
    }
    return [...s];
  }

  private verwerfenAeltesten() {
    this.zurueck.shift();
    this.gekuerzt++;
  }

  // Geschätzter Undo-Speicher (Netze + Deltas, die nur noch im Verlauf liegen) – für Tests und Diagnose
  undoSpeicherBytes(): number {
    const netzeJetzt = new Set(netzeVon(this.jetzt.zustand.szene));
    const nurUndoNetze = new Set<NetzDaten>();
    let summe = 0;
    const zustaende = (e: Eintrag) => [e.zustand, ...(e.teil ?? []).map((t) => t.zustand)];
    for (const e of [...this.zurueck, ...this.vor]) {
      if (e.delta) summe += deltaSpeicherBytes(e.delta);
      for (const z of zustaende(e)) {
        for (const n of netzeVon(z.szene)) {
          if (n !== LEERES_NETZ && !netzeJetzt.has(n)) nurUndoNetze.add(n);
        }
      }
    }
    for (const n of nurUndoNetze) summe += netzBytes(n);
    return summe;
  }

  // Älteste Schritte fallen weg, bis Schrittzahl und Speicher (nur Undo-eigene Shapes und Netze) im Rahmen sind –
  // nie der Anker einer offenen Marke oder etwas danach
  private kuerzen() {
    // Vorne abschneiden geht nur bis vor den ersten Anker: steht einer ganz vorn, bleibt alles (die Marke braucht
    // ihn zum Zusammenfassen; zurücksetzen könnte sie auch ohne, sie hat ihre Kopien)
    const darfVorne = () => this.zurueck.length > 0 && !this.aktiveMarken().some((m) => m.anker === this.zurueck[0]);
    while (this.zurueck.length > this.grenzen.schritte && darfVorne()) this.verwerfenAeltesten();
    const groesse = this.grenzen.groesse;
    const netzeJetzt = new Set(netzeVon(this.jetzt.zustand.szene));
    const zustaende = (e: Eintrag) => [e.zustand, ...(e.teil ?? []).map((t) => t.zustand)];
    // Ohne Größen-Schätzer und ohne Netze/Deltas im Undo gibt es nichts zu wiegen (der übliche Fall: schnell zurück)
    if (!groesse && !this.zurueck.some((e) => Boolean(e.delta) || zustaende(e).some((z) => netzeVon(z.szene).some((n) => n !== LEERES_NETZ && !netzeJetzt.has(n))))) return;
    const imJetzt = new Set(handlesVon(this.jetzt.zustand.szene));
    const bytes = () => {
      const nurUndo = new Set<Handle>();
      const nurUndoNetze = new Set<NetzDaten>();
      let summe = 0;
      for (const e of this.zurueck) {
        if (e.delta) summe += deltaSpeicherBytes(e.delta);
        for (const z of zustaende(e)) {
          if (groesse) for (const h of handlesVon(z.szene)) if (!imJetzt.has(h)) nurUndo.add(h);
          for (const n of netzeVon(z.szene)) if (n !== LEERES_NETZ && !netzeJetzt.has(n)) nurUndoNetze.add(n);
        }
      }
      if (groesse) for (const h of nurUndo) summe += groesse(h);
      for (const n of nurUndoNetze) summe += netzBytes(n);
      return summe;
    };
    while (this.zurueck.length > 1 && darfVorne() && bytes() > this.grenzen.bytes) this.verwerfenAeltesten();
  }
}
