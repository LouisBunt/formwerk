// Der Vermittler (docs/plugins.md#bausteine; erlaubte Anfragen und Grenzen: #bauen, #grenzen): steht zwischen einem Plugin und dem Kern. Ein Plugin bekommt den Kern
// nie selbst – jede seiner Anfragen läuft hier durch und wird geprüft, als käme sie von einem Fremden:
//   - nur Arten von der Liste (kein aufraeumen, sichern, zaehler, lesen/schreiben, importieren/exportieren),
//   - nur Handles, die in diesem Bau entstanden sind (fremde Körper der Szene sind unsichtbar),
//   - nur Daten (keine Klassen, keine Funktionen), in Grenzen für Menge, Größe und Gleichzeitigkeit.
// Es gibt einen Vermittler je Ruf (ein `bauen`). Was das Plugin am Ende als Ergebnis nennt, übernimmt der Kern
// (uebernehmen), alles andere gibt schliessen() frei – auch wenn das Plugin abstürzt, hängt oder abgebrochen wird.
//
// Dazu Anfragen, die keine Kern-Arten sind:
//   - werkzeug: ein Werkzeug als Daten (Zylinder, Kegel, Prisma, Quader, Rundquader, Achteck) – gebaut mit dem
//     Werkzeugbau des Kerns, aber über diesen Vermittler (dieselben Grenzen; der Körper gehört dem Bau);
//   - cacheWerkzeug, cacheTeil/cacheAblegen/cacheVerwerfen: der Teil-Cache des Laufs. Was aus dem Cache kommt,
//     ist „geliehen“: als Eingabe und als Ergebnis erlaubt, freigeben kann das Plugin es nicht – es gehört dem Cache.
//     Ein Teil, das das Plugin selbst baut und ablegt, geht vom Bau an den Cache über.

import { z } from "zod";
import { type Art, type Handle, KernFehler, type FehlerCode, type KernV2 } from "../kern2/protokoll.ts";
import { ANFRAGE_HANDLES, ERGEBNIS_HANDLES, handlesIn, istHandle } from "../kern2/umschreiben.ts";
import { type TeilCache, type Werkzeug, werkzeugBauen, werkzeugSchluessel } from "../werkzeuge/werkzeugbau.ts";
import { kurzText } from "./daten.ts";
import { tr } from "../sprache/sprache.ts";

export const GRENZEN = {
  teile: 256, // Teile im Ergebnis eines Baus
  handles: 4096, // gleichzeitig lebende Handles eines Baus
  anfragen: 20_000, // Anfragen je Bau
  gleichzeitig: 64, // offene Anfragen
  bytes: 16 << 20, // Größe einer Anfrage (geschätzt)
  knoten: 200_000, // Werte in einer Anfrage
  tiefe: 32,
};

const ERLAUBT: ReadonlySet<string> = new Set<Art>([
  "primitiv", "kurve", "regionen", "hochziehen", "boolean", "rundung", "fase", "einbacken", "info", "huelle", "messen",
  "tessellieren", "drehen", "flaechenVersetzen", "schale", "loft", "teilen", "sweep", "entformen", "projektion2d", "gewinde", "flaecheEntfernen", "flaecheTeilen", "verdicken", "aufwickeln", "blechFlansch", "blechAbwickeln", "freigeben", "status",
]);

// Anfragen des Plugins, die der Vermittler selbst beantwortet (keine Kern-Arten)
const SONDER: ReadonlySet<string> = new Set(["werkzeug", "cacheWerkzeug", "cacheTeil", "cacheAblegen", "cacheVerwerfen"]);
const SCHLUESSEL_MAX = 4096;

// Werkzeuge, die ein Plugin bauen lassen darf (werkzeuge/werkzeugbau.ts) – nur Zahlen, geprüft vor dem Bau
const zahl = z.number().finite();
const vec3 = z.tuple([zahl, zahl, zahl]);
const ebene = z.object({ ursprung: vec3, normale: vec3, xRichtung: vec3 });
const rolle = z.enum(["schaft", "kopf", "mutter", "einsatz", "fase"]).default("schaft");
const WerkzeugSchema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("zylinder"), basis: vec3, achse: vec3, radius: zahl, hoehe: zahl, rolle }),
  z.object({ art: z.literal("kegel"), basis: vec3, achse: vec3, radius1: zahl, radius2: zahl, hoehe: zahl, rolle }),
  z.object({ art: z.literal("prisma"), ebene, punkte: z.array(vec3).min(3).max(10_000), richtung: vec3, hoehe: zahl, rolle }),
  z.object({ art: z.literal("quader"), ecke: vec3, groesse: vec3 }),
  z.object({ art: z.literal("rundquader"), ebene, mitte: z.tuple([zahl, zahl]), breite: zahl, tiefe: zahl, radius: zahl, hoehe: zahl }),
  z.object({ art: z.literal("achteck"), basis: vec3, achse: vec3, u: vec3, r: zahl, hoehe: zahl }),
]);
export const WERKZEUG_ARTEN = ["zylinder", "kegel", "prisma", "quader", "rundquader", "achteck"] as const;

function werkzeugLesen(roh: unknown): Werkzeug {
  const r = WerkzeugSchema.safeParse(roh);
  if (r.success) return r.data as Werkzeug;
  const art = roh !== null && typeof roh === "object" ? (roh as Feld).art : undefined;
  if (typeof art !== "string" || !(WERKZEUG_ARTEN as readonly string[]).includes(art)) throw fehler("ungueltige_eingabe", tr`Werkzeug: art ist eins von ${WERKZEUG_ARTEN.join(", ")}.`);
  const i = r.error.issues[0];
  throw fehler("ungueltige_eingabe", tr`Werkzeug „${art}“: ${i?.path.join(".") || tr("Daten")} – ${i?.message ?? tr("ungültig")}.`);
}

export interface VermittlerOptionen {
  /** Jedes Handle, das dem Bau neu gehört – der Ablauf schützt es damit vor dem Aufräumen des Kerns. */
  belegen?: (h: Handle) => void;
  grenzen?: Partial<typeof GRENZEN>;
  /** Teil-Cache des Laufs (Schlüssel kommen schon mit dem Präfix des Plugins an) – ohne ihn keine cache-Anfragen. */
  cache?: TeilCache;
}

const fehler = (code: FehlerCode, text: string, details?: Record<string, unknown>) => new KernFehler({ code, text, details });

type Feld = Record<string, unknown>;

// Nur Daten: Zahlen, Texte, Wahrheitswerte, null/undefined, Listen, schlichte Objekte, Zahlenfelder (TypedArray).
// Über einen MessagePort kommt ohnehin nichts anderes als Daten an – aber auch Map, Date oder RegExp, und die
// versteht der Kern nicht. Liefert die geschätzte Größe in Bytes.
function datenPruefen(wert: unknown, g: typeof GRENZEN): number {
  let knoten = 0;
  let bytes = 0;
  const gehe = (w: unknown, tiefe: number): void => {
    if (++knoten > g.knoten) throw fehler("ungueltige_eingabe", tr("Die Anfrage ist zu groß."), { grenze: "knoten" });
    switch (typeof w) {
      case "number": case "boolean": case "undefined":
        bytes += 8;
        return;
      case "string":
        bytes += 2 * w.length;
        return;
      case "object":
        break;
      default:
        throw fehler("ungueltige_eingabe", tr`Die Anfrage enthält etwas, das keine Daten sind (${typeof w}).`);
    }
    if (w === null) return;
    if (tiefe > g.tiefe) throw fehler("ungueltige_eingabe", tr("Die Anfrage ist zu tief verschachtelt."), { grenze: "tiefe" });
    if (ArrayBuffer.isView(w)) {
      if (w instanceof DataView) throw fehler("ungueltige_eingabe", tr("Die Anfrage enthält etwas, das keine Daten sind (DataView)."));
      bytes += w.byteLength;
    } else if (Array.isArray(w)) {
      knoten += w.length; // auch Lücken zählen: Array(1e9) ist klein, aber teuer zu durchlaufen
      if (knoten > g.knoten) throw fehler("ungueltige_eingabe", tr("Die Anfrage ist zu groß."), { grenze: "knoten" });
      for (const x of w) gehe(x, tiefe + 1);
    } else {
      const p = Object.getPrototypeOf(w);
      if (p !== Object.prototype && p !== null) throw fehler("ungueltige_eingabe", tr("Die Anfrage enthält etwas, das keine Daten sind."));
      for (const [k, x] of Object.entries(w as Feld)) {
        bytes += 2 * k.length;
        gehe(x, tiefe + 1);
      }
    }
    if (bytes > g.bytes) throw fehler("ungueltige_eingabe", tr("Die Anfrage ist zu groß."), { grenze: "bytes" });
  };
  gehe(wert, 0);
  if (bytes > g.bytes) throw fehler("ungueltige_eingabe", tr("Die Anfrage ist zu groß."), { grenze: "bytes" });
  return bytes;
}

export class Vermittler {
  private readonly eigen = new Set<Handle>();
  private readonly geliehen = new Set<Handle>(); // aus dem Teil-Cache: nutzen ja, freigeben nein
  private readonly bauten = new Map<string, { ja(h: Handle): void; nein(e: Error): void }>(); // cacheTeil: Plugin baut
  private readonly grenzen: typeof GRENZEN;
  private readonly abbruch = new AbortController();
  private readonly belegen?: (h: Handle) => void;
  private readonly kern: KernV2;
  private readonly cache?: TeilCache;
  private zu = false;
  private zahl = 0;
  private offen = 0;
  private schluesselZeichen = 0; // Cache-Schlüssel dieses Baus zusammen (Speicher im Wirt)

  constructor(kern: KernV2, o: VermittlerOptionen = {}) {
    this.kern = kern;
    this.grenzen = { ...GRENZEN, ...o.grenzen };
    this.belegen = o.belegen;
    this.cache = o.cache;
  }

  /** Lebende Handles dieses Baus. */
  get handles(): number {
    return this.eigen.size;
  }
  /** Höchstzahl der Teile im Ergebnis (leitung.ts bauPruefen). */
  get teileGrenze(): number {
    return this.grenzen.teile;
  }
  get geschlossen(): boolean {
    return this.zu;
  }

  /** Ein Handle aus dem Teil-Cache (als Ergebnis gehört es weiter dem Cache, nicht dem Kern-Bau)? */
  istGeliehen(h: Handle): boolean {
    return this.geliehen.has(h);
  }

  /** Eine Anfrage des Plugins. `art` und `daten` sind ungeprüft. Fehler sind immer KernFehler. */
  async anfrage(art: unknown, daten: unknown): Promise<unknown> {
    if (this.zu) throw fehler("abgebrochen", tr("Der Bau ist beendet."));
    const sonder = typeof art === "string" && SONDER.has(art);
    if (typeof art !== "string" || (!ERLAUBT.has(art) && !sonder)) throw fehler("nicht_unterstuetzt", tr`Die Anfrage „${kurzText(art, 40)}“ steht Plugins nicht offen.`);
    if (++this.zahl > this.grenzen.anfragen) throw fehler("ungueltige_eingabe", tr("Das Plugin stellt zu viele Anfragen an den Kern."), { grenze: "anfragen" });
    if (this.offen >= this.grenzen.gleichzeitig) throw fehler("ungueltige_eingabe", tr("Das Plugin stellt zu viele Anfragen gleichzeitig."), { grenze: "gleichzeitig" });
    if (daten === undefined || daten === null) daten = {};
    if (typeof daten !== "object" || Array.isArray(daten) || ArrayBuffer.isView(daten)) throw fehler("ungueltige_eingabe", tr("Die Anfrage braucht ein Objekt mit Daten."));
    datenPruefen(daten, this.grenzen);
    if (sonder) {
      // werkzeug zählt über seine eigenen Kern-Anfragen; die Cache-Anfragen zählen hier mit (sonst warteten beliebig
      // viele gleichzeitig im Wirt – auch auf Baue des Rahmens, die keine Grenze dieses Vermittlers kennen)
      if (art === "werkzeug") return this.sonder(art, daten as Feld);
      this.offen++;
      try {
        return await this.sonder(art, daten as Feld);
      } finally {
        this.offen--;
      }
    }
    const a = art as Art;

    if (a === "freigeben") daten = { handles: this.abgeben((daten as Feld).handles) };
    else if (a === "status") daten = {};
    else for (const pfad of ANFRAGE_HANDLES[a]) this.besitzPruefen(daten, pfad.split("."));

    this.offen++;
    let r: unknown;
    try {
      // KernV2 ist je Art typisiert; hier steht die Art erst zur Laufzeit fest – der Kern prüft die Daten selbst
      r = await (this.kern.anfrage as (art: Art, daten: unknown, o: { signal: AbortSignal }) => Promise<unknown>)(a, daten, { signal: this.abbruch.signal });
    } catch (e) {
      if (e instanceof KernFehler) throw e;
      throw fehler("geometrie_fehlgeschlagen", String((e as Error)?.message ?? e).slice(0, 500));
    } finally {
      this.offen--;
    }

    const neu = handlesIn(r, ERGEBNIS_HANDLES[a]).filter((h) => !this.eigen.has(h));
    if (neu.length) {
      // Kam das Ergebnis nach dem Ende an oder sprengt es die Grenze, bleibt nichts davon im Kern liegen (geliehene
      // Körper aus dem Teil-Cache zählen mit: auch sie hält dieser Bau fest)
      const zuViel = !this.zu && this.eigen.size + this.geliehen.size + neu.length > this.grenzen.handles;
      if (this.zu || zuViel) {
        await this.kern.anfrage("freigeben", { handles: neu }).catch(() => {});
        throw zuViel ? fehler("ungueltige_eingabe", tr("Das Plugin hält zu viele Körper gleichzeitig."), { grenze: "handles" }) : fehler("abgebrochen", tr("Der Bau ist beendet."));
      }
      for (const h of neu) {
        this.eigen.add(h);
        this.belegen?.(h);
      }
    }
    if (a === "status") {
      const s = r as { kern: unknown; version: unknown; protokoll: unknown };
      return { kern: s.kern, version: s.version, protokoll: s.protokoll };
    }
    return r;
  }

  /**
   * Der Kern übernimmt Handles des Baus (das Ergebnis); schliessen() gibt sie dann nicht mehr frei. Geliehene (aus dem
   * Teil-Cache) bleiben beim Cache; dasselbe Handle darf mehrfach vorkommen (eine Serie teilt sich einen Körper).
   */
  uebernehmen(handles: readonly Handle[]): Handle[] {
    for (const h of handles) if (!this.eigen.has(h) && !this.geliehen.has(h)) throw fehler("nicht_gefunden", tr("Das Ergebnis nennt einen Körper, der nicht aus diesem Bau stammt."));
    for (const h of handles) this.eigen.delete(h);
    return [...handles];
  }

  /** Ende des Baus: laufende Anfragen abbrechen, alles Übrige freigeben. Mehrfach erlaubt. */
  async schliessen(): Promise<void> {
    if (this.zu) return;
    this.zu = true;
    this.abbruch.abort();
    // Teile, die das Plugin für den Cache bauen wollte, kommen nicht mehr – der Cache vergisst den Eintrag
    for (const b of this.bauten.values()) b.nein(fehler("abgebrochen", tr("Der Bau ist beendet.")));
    this.bauten.clear();
    const rest = [...this.eigen];
    this.eigen.clear();
    if (rest.length) await this.kern.anfrage("freigeben", { handles: rest }).catch(() => {});
  }

  // ── Anfragen ohne Kern-Art (werkzeug, Teil-Cache) ──

  private nachEnde(): void {
    if (this.zu) throw fehler("abgebrochen", tr("Der Bau ist beendet."));
  }

  private cacheNoetig(): TeilCache {
    if (!this.cache) throw fehler("nicht_unterstuetzt", tr("In diesem Ruf gibt es keinen Teil-Cache."));
    return this.cache;
  }

  private schluessel(d: Feld): string {
    const s = d.schluessel;
    if (typeof s !== "string" || !s || s.length > SCHLUESSEL_MAX) throw fehler("ungueltige_eingabe", tr`Der Schlüssel eines Cache-Teils ist ein Text mit 1 bis ${SCHLUESSEL_MAX} Zeichen.`);
    return s;
  }

  // Körper, die dieser Bau hält – eigene und geliehene – gegen die Grenze; Schlüssel zusammen gegen ein Speicherbudget
  private quotePruefen(): void {
    if (this.eigen.size + this.geliehen.size >= this.grenzen.handles) throw fehler("ungueltige_eingabe", tr("Das Plugin hält zu viele Körper gleichzeitig."), { grenze: "handles" });
  }
  private schluesselBuchen(laenge: number): boolean {
    this.schluesselZeichen += laenge;
    return this.schluesselZeichen <= this.grenzen.bytes / 2;
  }

  private async sonder(art: string, d: Feld): Promise<unknown> {
    switch (art) {
      case "werkzeug": {
        const w = werkzeugLesen(d.werkzeug);
        // Der Werkzeugbau des Kerns, seine Anfragen aber über diesen Vermittler: Grenzen und Eigentum wie sonst
        const ueberMich = { anfrage: (a: Art, daten: unknown) => this.anfrage(a, daten) } as unknown as KernV2;
        const g = await werkzeugBauen(ueberMich, w);
        if (g.zwischen.length) await this.anfrage("freigeben", { handles: g.zwischen });
        return { handle: g.handle };
      }
      case "cacheWerkzeug": {
        const cache = this.cacheNoetig();
        const w = werkzeugLesen(d.werkzeug);
        // Ein großes Werkzeug (lange Punktliste) käme mit seinem ganzen JSON als Schlüssel in den Cache – es wird
        // ohne Cache gebaut und gehört dann dem Bau, wie bei werkzeug
        const sw = werkzeugSchluessel(w);
        if (sw.length > SCHLUESSEL_MAX || !this.schluesselBuchen(sw.length)) {
          // werkzeug zählt über seine eigenen Kern-Anfragen – diese Anfrage dann nicht noch einmal
          this.offen--;
          try {
            return await this.sonder("werkzeug", d);
          } finally {
            this.offen++;
          }
        }
        this.quotePruefen();
        const h = await cache.werkzeug(w);
        this.nachEnde();
        this.geliehen.add(h);
        return { handle: h };
      }
      case "cacheTeil": {
        const cache = this.cacheNoetig();
        const s = this.schluessel(d);
        // Nie auf den eigenen offenen Bau warten – er käme nie: das Plugin wartet ja auf diese Antwort
        if (this.bauten.has(s)) throw fehler("ungueltige_eingabe", tr("Dieses Teil baut das Plugin gerade selbst – erst cacheAblegen oder cacheVerwerfen."));
        if (!this.schluesselBuchen(s.length)) throw fehler("ungueltige_eingabe", tr("Die Cache-Schlüssel dieses Baus sind zusammen zu groß."), { grenze: "bytes" });
        this.quotePruefen();
        // Fehlt der Eintrag, ruft der Cache `bauen` gleich auf: dann baut das Plugin und legt das Teil mit
        // cacheAblegen ab (oder meldet cacheVerwerfen). Baut es gerade ein anderer Bau, wartet diese Anfrage darauf.
        let auftrag = false;
        const p = cache.teil(s, () => {
          auftrag = true;
          return new Promise<Handle>((ja, nein) => this.bauten.set(s, { ja, nein }));
        });
        if (auftrag) {
          p.catch(() => {});
          return { bauen: true };
        }
        const h = await p;
        this.nachEnde();
        this.geliehen.add(h);
        return { handle: h };
      }
      case "cacheAblegen": {
        const s = this.schluessel(d);
        const b = this.bauten.get(s);
        if (!b) throw fehler("ungueltige_eingabe", tr("Für diesen Schlüssel steht kein Bau aus (erst cacheTeil)."));
        const h = d.handle;
        try {
          if (istHandle(h) && this.geliehen.has(h)) throw fehler("ungueltige_eingabe", tr("Ein Körper aus dem Cache lässt sich nicht unter einem zweiten Schlüssel ablegen – eine Kopie (einbacken) geht."));
          this.besitz(h);
        } catch (e) {
          this.bauten.delete(s);
          b.nein(e as Error);
          throw e;
        }
        this.bauten.delete(s);
        this.eigen.delete(h as Handle);
        this.geliehen.add(h as Handle);
        b.ja(h as Handle);
        return { handle: h };
      }
      case "cacheVerwerfen": {
        const s = this.schluessel(d);
        const b = this.bauten.get(s);
        if (b) {
          this.bauten.delete(s);
          b.nein(fehler("geometrie_fehlgeschlagen", tr("Das Plugin hat das Teil nicht gebaut.")));
        }
        return {};
      }
      default:
        throw fehler("nicht_unterstuetzt", tr`Die Anfrage „${art.slice(0, 40)}“ steht Plugins nicht offen.`);
    }
  }

  // Ein Handle-Feld der Anfrage: fehlt es (optional) oder führt der Weg ins Leere, entscheidet der Kern. Steht dort
  // aber etwas, muss es ein Handle dieses Baus sein – ob es die Nummer sonst gibt, erfährt das Plugin nicht.
  private besitzPruefen(wert: unknown, teile: string[]): void {
    if (wert === null || typeof wert !== "object") return;
    const [kopf, ...rest] = teile;
    const liste = kopf.endsWith("[]");
    const v = (wert as Feld)[liste ? kopf.slice(0, -2) : kopf];
    if (v === undefined) return;
    if (rest.length) return this.besitzPruefen(v, rest);
    if (!liste) return this.besitz(v);
    if (!Array.isArray(v)) throw fehler("ungueltige_eingabe", tr("Hier wird eine Liste von Körpern erwartet."));
    for (const h of v) this.besitz(h);
  }

  private besitz(h: unknown): void {
    if (!istHandle(h)) throw fehler("ungueltige_eingabe", tr("Hier wird ein Körper oder eine Kurve aus diesem Bau erwartet."));
    if (!this.eigen.has(h) && !this.geliehen.has(h)) throw fehler("nicht_gefunden", tr("Diesen Körper gibt es in diesem Bau nicht (mehr)."), { handle: h });
  }

  // freigeben ist nachsichtig wie im Kern: Fremdes und schon Freigegebenes zählt nicht – erreicht den Kern aber auch nie
  private abgeben(handles: unknown): Handle[] {
    if (!Array.isArray(handles)) throw fehler("ungueltige_eingabe", tr("freigeben braucht eine Liste von Körpern."));
    const aus: Handle[] = [];
    for (const h of handles) if (istHandle(h) && this.eigen.delete(h)) aus.push(h);
    return aus;
  }
}
