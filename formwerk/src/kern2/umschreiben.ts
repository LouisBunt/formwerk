// Wo im Protokoll Handles stehen – und die Umschreibtabelle des Speicher-Neustarts (K6, kern2/client.ts), die darauf aufbaut.
//
// Normalfall nach einem Worker-Neustart: Der neue Worker liest jedes Handle unter derselben Nummer (lesen {handle}).
// Kann er das nicht (fwkern ignoriert das Feld), hält PortKern eine Tabelle extern ↔ intern: Szene, Verlauf und
// Caches behalten ihre Nummern, PortKern übersetzt jede Anfrage und jedes Ergebnis. Neue Handles bekommen externe
// Nummern ab dem alten Zähler, damit keine Nummer zweimal vorkommt (Netz- und Info-Caches hängen daran).
// Tags werden nie übersetzt: sie überleben schreiben/lesen unverändert.

import { type Anfragen, type Art, type Ergebnisse, type Fehler, type Handle, KernFehler } from "./protokoll.ts";
import { tr } from "../sprache/sprache.ts";

// Pfade in den Daten: "a.b" = Feld b in Feld a, "x[]" = jedes Element des Felds x. Fehlt ein Feld (optional), zählt
// es nicht. Der Typ verlangt einen Eintrag je Art – eine neue Anfrage lässt sich ohne diese Angabe nicht übersetzen.
type Pfade = { readonly [A in Art]: readonly string[] };

export const ANFRAGE_HANDLES: Pfade = {
  status: [], primitiv: [], kurve: [], importieren: [], loft: [],
  lesen: [], // lesen.handle ist eine gewünschte Nummer, kein vorhandenes Handle (siehe Umschreibung.anfrage)
  zaehler: [], // Zähler, keine Handles – im Rückfall führt PortKern den externen Zähler selbst
  regionen: ["kurven[]"],
  hochziehen: ["profil", "boolean.ziel"],
  boolean: ["ziel", "werkzeuge[]"],
  rundung: ["koerper"], fase: ["koerper"], drehen: ["profil"],
  flaechenVersetzen: ["koerper"], schale: ["koerper"],
  teilen: ["koerper"], sweep: ["profil", "pfad", "pfadKurven[]"],
  entformen: ["koerper"], projektion2d: ["handles[]"], gewinde: ["koerper"],
  flaecheEntfernen: ["koerper"], flaecheTeilen: ["koerper"], verdicken: ["koerper"], aufwickeln: ["koerper"],
  blechFlansch: ["koerper"], blechAbwickeln: ["koerper"],
  einbacken: ["handle"], tessellieren: ["handle"], info: ["handle"], huelle: ["handle"], schreiben: ["handle"],
  messen: ["a.handle", "b.handle"],
  exportieren: ["handles[]"], sichern: ["handles[]"],
  aufraeumen: ["lebend[]"], freigeben: ["handles[]"],
};

export const ERGEBNIS_HANDLES: Pfade = {
  status: [], tessellieren: [], info: [], huelle: [], messen: [], schreiben: [], exportieren: [], aufraeumen: [], sichern: [], freigeben: [], zaehler: [], projektion2d: [],
  primitiv: ["koerper"], kurve: ["kurve"], regionen: ["regionen[]"], importieren: ["koerper[]"],
  hochziehen: ["koerper"], boolean: ["koerper"], rundung: ["koerper"], fase: ["koerper"], drehen: ["koerper"],
  flaechenVersetzen: ["koerper"], schale: ["koerper"], loft: ["koerper"], sweep: ["koerper"], teilen: ["koerper[]"], entformen: ["koerper"], gewinde: ["koerper"],
  flaecheEntfernen: ["koerper"], flaecheTeilen: ["koerper"], verdicken: ["koerper"], aufwickeln: ["koerper"],
  blechFlansch: ["koerper"], blechAbwickeln: ["koerper"],
  einbacken: ["handle"], lesen: ["handle"],
};

// Unbekannte Handles in diesen Feldern sind kein Fehler: freigeben ist idempotent, aufraeumen behält nur Bekanntes
const NACHSICHTIG: Partial<Record<Art, true>> = { freigeben: true, aufraeumen: true };

type Feld = Record<string, unknown>;

/** Kopie von `wert`, in der jedes Handle auf den Pfaden durch f(h) ersetzt ist (null = Element weglassen). */
export function abbilden<T>(wert: T, pfade: readonly string[], f: (h: Handle) => Handle | null): T {
  let aus = wert as unknown;
  for (const pfad of pfade) aus = pfadAbbilden(aus, pfad.split("."), f);
  return aus as T;
}

function pfadAbbilden(wert: unknown, teile: string[], f: (h: Handle) => Handle | null): unknown {
  if (wert === null || typeof wert !== "object") return wert;
  const [kopf, ...rest] = teile;
  const liste = kopf.endsWith("[]");
  const name = liste ? kopf.slice(0, -2) : kopf;
  const alt = (wert as Feld)[name];
  if (alt === undefined) return wert;
  let neu: unknown;
  if (rest.length) neu = pfadAbbilden(alt, rest, f);
  else if (liste) neu = Array.isArray(alt) ? alt.flatMap((h) => (istHandle(h) ? (f(h) ?? []) : [h])) : alt;
  else neu = istHandle(alt) ? (f(alt) ?? alt) : alt;
  return { ...(wert as Feld), [name]: neu };
}

/** Alle Handles auf den Pfaden (z. B. für den höchsten je gesehenen Handle). */
export function handlesIn(wert: unknown, pfade: readonly string[]): Handle[] {
  const aus: Handle[] = [];
  abbilden(wert, pfade, (h) => (aus.push(h), h));
  return aus;
}

// Nur echte Handles werden übersetzt; alles andere geht unverändert an den Kern, der es wie gewohnt ablehnt
export const istHandle = (h: unknown): h is Handle => Number.isInteger(h) && (h as number) >= 1 && (h as number) <= 0xffffffff;

/** Je Anfrage: welche interne Nummer für welche externe stand (für Fehlerdetails und gewünschte Nummern). */
export interface Uebersetzt<A extends Art> {
  daten: Anfragen[A];
  zuExtern: Map<Handle, Handle>;
  gewuenscht?: Handle; // lesen {handle}: diese externe Nummer bekommt das Ergebnis
}

export class Umschreibung {
  private intern = new Map<Handle, Handle>(); // extern → intern
  private extern = new Map<Handle, Handle>(); // intern → extern
  naechstesExtern: number;

  constructor(naechstesExtern: number) {
    this.naechstesExtern = naechstesExtern;
  }

  get groesse() { return this.intern.size; }

  setzen(extern: Handle, intern: Handle) {
    this.intern.set(extern, intern);
    this.extern.set(intern, extern);
    this.naechstesExtern = Math.max(this.naechstesExtern, extern + 1);
  }

  internVon(extern: Handle): Handle | undefined { return this.intern.get(extern); }

  /** Extern → intern. Ein unbekanntes Handle meldet nicht_gefunden wie der Kern (außer bei freigeben/aufraeumen). */
  anfrage<A extends Art>(art: A, daten: Anfragen[A]): Uebersetzt<A> {
    const zuExtern = new Map<Handle, Handle>();
    let uebersetzt = abbilden(daten, ANFRAGE_HANDLES[art], (h) => {
      const i = this.intern.get(h);
      if (i !== undefined) return (zuExtern.set(i, h), i);
      if (NACHSICHTIG[art]) return null;
      throw new KernFehler({ code: "nicht_gefunden", text: tr`Handle ${h} ist unbekannt oder freigegeben`, details: { handle: h } });
    });
    let gewuenscht: Handle | undefined;
    if (art === "lesen") {
      const { handle, ...rest } = uebersetzt as Anfragen["lesen"];
      if (handle !== undefined) {
        // dieselbe Regel wie im Kern: nur ab dem Zähler, jede Nummer nur einmal
        if (!istHandle(handle) || handle < this.naechstesExtern)
          throw new KernFehler({ code: "ungueltige_eingabe", text: tr`lesen: Handle ${handle} war in dieser Sitzung schon vergeben (frei ab ${this.naechstesExtern}) – Handle-Nummern kommen nie zweimal vor`, details: { handle } });
        gewuenscht = handle;
        this.naechstesExtern = handle + 1; // schon jetzt reservieren: ein zweites lesen mit derselben Nummer scheitert
        uebersetzt = rest as Anfragen[A];
      }
    }
    return { daten: uebersetzt, zuExtern, gewuenscht };
  }

  /** Intern → extern. Neue interne Handles bekommen die nächste freie externe Nummer. */
  ergebnis<A extends Art>(art: A, ergebnis: Ergebnisse[A], u: Uebersetzt<A>): Ergebnisse[A] {
    return abbilden(ergebnis, ERGEBNIS_HANDLES[art], (i) => {
      const e = this.extern.get(i);
      if (e !== undefined) return e;
      const neu = u.gewuenscht ?? this.naechstesExtern;
      this.setzen(neu, i);
      return neu;
    });
  }

  /** Fehlerdetails des Kerns zeigen interne Nummern – zurück auf die externe der Anfrage. */
  fehler(f: Fehler, u: Uebersetzt<Art>): Fehler {
    const h = f.details?.handle;
    if (typeof h !== "number") return f;
    const e = u.zuExtern.get(h) ?? this.extern.get(h);
    return e === undefined ? f : { ...f, details: { ...f.details, handle: e } };
  }

  /** Nach erfolgreichem freigeben/aufraeumen: Zuordnungen der weggefallenen Handles löschen (Daten extern). */
  nachErfolg<A extends Art>(art: A, daten: Anfragen[A]) {
    const weg = (e: Handle) => {
      const i = this.intern.get(e);
      if (i === undefined) return;
      this.intern.delete(e);
      this.extern.delete(i);
    };
    if (art === "freigeben") for (const e of (daten as Anfragen["freigeben"]).handles) weg(e);
    if (art === "aufraeumen") {
      const lebend = new Set((daten as Anfragen["aufraeumen"]).lebend);
      for (const e of [...this.intern.keys()]) if (!lebend.has(e)) weg(e);
    }
  }
}
