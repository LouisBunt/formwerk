// Wiederherstellungs-Vorrat des WASM-Kerns: je lebendem Handle sein Shape als brep-bin ohne
// Dreiecksnetz, mit den Tags, im UI-Faden. Stirbt der Worker (Trap in OpenCascade, Speicher voll, beendet), liest
// PortKern daraus einen frischen unter denselben Nummern (client.ts). Vorbild ist das Journal des nativen Kern-Hosts
// (electron/kernhost.mjs) – nur im Speicher: der WASM-Kern stirbt allein, die Oberfläche lebt weiter.
//
// Was nicht im Vorrat liegt, ist nach einem Ausfall verloren und wird genannt, nie still übergangen: ein Handle, dessen
// Abzug noch unterwegs war, eines über der Speichergrenze und eines, das der neue Kern nicht lesen kann.
// Daneben merkt sich der Vorrat die höchste je gesehene Handle-Nummer und den höchsten Tag, den die Oberfläche gesehen
// haben kann – der Ersatz setzt die Zähler dahinter fort, damit keine Nummer zweimal vorkommt (Netz- und Info-Caches
// hängen an Handles, Auswahlen und Merkmale an Tags). Nur Tags, hinter die der Kern seinen Zähler setzen kann, zählen,
// und die Eingabe-Tags eines lesen erst, wenn der Kern es angenommen hat (client.ts).
// Die Grenze gilt für alles, was der Vorrat hält: Daten und Verwaltung. Handles ohne Daten über der Grenze stehen als
// Bereiche da (sie entstehen der Reihe nach) – zehntausende kosten so viel wie einer, nur Lücken kosten je einen Bereich.
// Auch die Bereiche haben ein Budget: was unter der Grenze frei ist, mindestens BEREICHE_MINDESTENS (der feste Spielraum
// VORRAT_SPIELRAUM über der Grenze). Ist es erschöpft, führt der Vorrat den Überlauf gröber (Bereiche, unten): statt
// eines weiteren Bereichs wächst ein Nachbar über die Lücke, statt einer Teilung bleibt ein freigegebenes Handle in seinem
// Bereich stehen. Was so mitgezählt wird, steht nach einem Ausfall mit in `verloren` – mehr, nie weniger.

import type { Handle, Tag, TagHistorie } from "./protokoll.ts";

/** Standard-Speichergrenze des Vorrats im UI-Faden (Bytes). Darüber bleiben neue Shapes ohne Vorrat. */
export const VORRAT_GRENZE = 256 * 2 ** 20;
// Verwaltung je Handle ohne Daten (unterwegs, fehler) bzw. je Bereich über der Grenze, geschätzt in Bytes
const VERWALTUNG = 48;
// So viele Bereiche über der Grenze darf die Verwaltung immer halten, auch wenn darunter nichts mehr frei ist
const BEREICHE_MINDESTENS = 64;
/** Fester Spielraum der Verwaltung über der Grenze: `bytes` bleibt unter grenze + VORRAT_SPIELRAUM – bis auf Handles, die
 *  einzeln zählen und seit dem letzten Ablegen dazukamen (Abzug unterwegs bis zu seiner Antwort, Abzug gescheitert) */
export const VORRAT_SPIELRAUM = VERWALTUNG * BEREICHE_MINDESTENS;
// Höchster Tag für den Höchststand: der Ersatz setzt seinen Zähler dahinter, und zaehler nimmt höchstens 2^32 − 1 an
// (wasmkern.ts). Größere, unsichere (2^53 + 1 === 2^53) oder keine ganzen Zahlen kann er nicht fortsetzen – sie
// vergifteten sonst den Zähler jeder späteren Wiederherstellung.
const TAG_HOECHSTENS = 2 ** 32 - 2;

export interface VorratEintrag {
  daten: Uint8Array;
  format: string; // "brep-bin" (Abzug des WASM-Kerns, ohne Netz) oder wie gelesen
  flaechenTags: Tag[];
  kantenTags: Tag[];
}

// Ohne Daten: der Abzug ist unterwegs, er passte nicht unter die Grenze, oder der Kern konnte das Shape nicht schreiben
export type OhneDaten = "unterwegs" | "voll" | "fehler";

// Belegter Speicher eines Eintrags: der ganze Puffer (eine Ansicht hielte ihn ganz fest), die Tag-Listen, Verwaltung
const groesse = (e: VorratEintrag) => e.daten.buffer.byteLength + 8 * (e.flaechenTags.length + e.kantenTags.length) + 96;

export class Vorrat {
  readonly grenze: number;
  private daten = new Map<Handle, VorratEintrag>();
  private ohne = new Map<Handle, Exclude<OhneDaten, "voll">>(); // einzeln: wenige zugleich (Abzüge unterwegs, Fehler)
  private ueber = new Bereiche(); // ohne Daten, weil sie nicht unter die Grenze passten
  private belegt = 0; // Daten (die Verwaltung rechnet `bytes` dazu)
  private hoechstesHandle = 0;
  private hoechsterTag = 0;
  private uebergelaufen = false; // seit der letzten Meldung über der Grenze (wieder frei erst unter 90 %)

  constructor(grenze = VORRAT_GRENZE) {
    this.grenze = grenze;
  }

  private get verwaltung() { return VERWALTUNG * (this.ohne.size + this.ueber.stuecke); }
  // Budget der Bereiche über der Grenze: was unter der Grenze neben Daten und Handles ohne Daten frei ist, mindestens
  // BEREICHE_MINDESTENS – darüber führt Bereiche den Überlauf gröber (siehe dort)
  private get bereicheHoechstens() {
    return Math.max(BEREICHE_MINDESTENS, Math.floor((this.grenze - this.belegt) / VERWALTUNG) - this.ohne.size);
  }
  get bytes() { return this.belegt + this.verwaltung; }
  get handles() { return this.daten.size; }
  /** Nächste freie Handle-Nummer bzw. nächster freier Tag für einen Ersatz-Worker */
  get naechstesHandle() { return this.hoechstesHandle + 1; }
  get naechsterTag() { return this.hoechsterTag + 1; }
  get voll() { return this.uebergelaufen; }

  // Über der Grenze nach dem Zusammenlegen auch ein freigegebenes Handle (Bereiche). ablegen kommt für ein solches nicht:
  // der Kern arbeitet der Reihe nach – ein Abzug, der vor der Freigabe hinausging, antwortet vor ihr, einer danach mit
  // nicht_gefunden
  lebt(h: Handle) { return this.daten.has(h) || this.ohne.has(h) || this.ueber.has(h); }
  zustand(h: Handle): "daten" | OhneDaten | undefined {
    return this.daten.has(h) ? "daten" : (this.ohne.get(h) ?? (this.ueber.has(h) ? "voll" : undefined));
  }
  // Über der Grenze ohne Daten: in einem Bereich und nicht anders geführt (Daten, unterwegs, fehler gelten zuerst)
  private ueberlauf(h: Handle) { return !this.daten.has(h) && !this.ohne.has(h); }
  /** Lebende Handles ohne Daten (mit diesem Grund) – ohne die Liste zu bauen */
  anzahlOhne(nur?: OhneDaten): number {
    let n = 0;
    if (nur !== "voll") for (const g of this.ohne.values()) if (!nur || g === nur) n++;
    if (!nur || nur === "voll") for (const h of this.ueber) if (this.ueberlauf(h)) n++;
    return n;
  }

  /** Neue Handles aus einem Ergebnis: lebend, die Daten folgen (Abzug unterwegs) */
  neu(hs: Iterable<Handle>) {
    for (const h of hs) {
      if (!this.daten.has(h)) {
        this.ueber.delete(h, this.bereicheHoechstens);
        this.ohne.set(h, "unterwegs");
      }
      if (h > this.hoechstesHandle) this.hoechstesHandle = h;
    }
  }

  /** Tags, die die Oberfläche gesehen haben kann (Historie, Abzüge, Zählerstand des Kerns) */
  tags(ts: Iterable<Tag>) {
    for (const t of ts) this.tag(t);
  }
  private tag(t: unknown) {
    if (typeof t === "number" && Number.isSafeInteger(t) && t >= 1 && t <= TAG_HOECHSTENS && t > this.hoechsterTag) this.hoechsterTag = t;
  }
  historie(h: TagHistorie) {
    for (const [a, bs] of h.abbildung) this.tags([a, ...bs]);
    for (const [g, qs] of h.erzeugtAus) this.tags([g, ...qs]);
  }
  /** Alle Tags einer Antwort an die Oberfläche: Flächen und Kanten (info, tessellieren), Fangpunkte, geschriebene Tags,
   *  Historie – jeder davon kann in einer Auswahl oder einem Merkmal stehen, auch wenn sein Shape nie in den Vorrat kam */
  gesehen(r: unknown) {
    if (!r || typeof r !== "object") return;
    const o = r as Record<string, unknown>;
    for (const feld of ["flaechen", "kanten", "fangpunkte"]) {
      const l = o[feld];
      if (Array.isArray(l)) for (const x of l) if (x && typeof x === "object") this.tag((x as { tag?: unknown }).tag);
    }
    for (const feld of ["flaechenTags", "kantenTags"]) {
      const l = o[feld];
      if (Array.isArray(l)) for (const t of l) this.tag(t);
    }
    const h = o.historie as Partial<TagHistorie> | undefined;
    if (h && Array.isArray(h.abbildung) && Array.isArray(h.erzeugtAus)) this.historie(h as TagHistorie);
    if (Array.isArray(o.historien)) {
      for (const x of o.historien) {
        const hi = x as Partial<TagHistorie> | undefined;
        if (hi && Array.isArray(hi.abbildung) && Array.isArray(hi.erzeugtAus)) this.historie(hi as TagHistorie);
      }
    }
  }

  /**
   * Daten eines lebenden Handles ablegen (ersetzt einen älteren Eintrag). „tot“: inzwischen freigegeben oder nicht mehr
   * lebend – nichts wird abgelegt, ein freigegebenes Shape darf nie wiederkommen; seine Tags zählen trotzdem zum
   * Höchststand (die Oberfläche kann sie gesehen haben). „voll“: passt nicht unter die Grenze, bleibt ohne Daten;
   * „erstmals-voll“ einmal je Überlauf (für die Meldung).
   */
  ablegen(h: Handle, e: VorratEintrag): "abgelegt" | "voll" | "erstmals-voll" | "tot" {
    this.tags(e.flaechenTags);
    this.tags(e.kantenTags);
    if (!this.lebt(h)) return "tot";
    const alt = this.daten.get(h);
    // mit der Verwaltung, wie sie jetzt ist (samt dem Eintrag dieses Handles): so bleibt Platz für den Bereich, in den
    // das nächste Handle über der Grenze kommt
    const danach = this.belegt - (alt ? groesse(alt) : 0) + groesse(e) + this.verwaltung;
    if (danach > this.grenze) {
      if (alt) {
        this.daten.delete(h);
        this.belegt -= groesse(alt);
      }
      this.ohne.delete(h);
      this.ueber.add(h, this.bereicheHoechstens);
      const erstmals = !this.uebergelaufen;
      this.uebergelaufen = true;
      return erstmals ? "erstmals-voll" : "voll";
    }
    this.daten.set(h, e);
    this.belegt += groesse(e) - (alt ? groesse(alt) : 0);
    this.ohne.delete(h);
    this.ueber.delete(h, this.bereicheHoechstens);
    return "abgelegt";
  }

  /** Abzug gescheitert (der Kern schreibt das Shape nicht): lebt weiter, aber ohne Daten */
  ohneDatenMerken(h: Handle, grund: OhneDaten) {
    if (!this.lebt(h) || this.daten.has(h)) return;
    if (grund === "voll") {
      this.ohne.delete(h);
      this.ueber.add(h, this.bereicheHoechstens);
    } else {
      this.ueber.delete(h, this.bereicheHoechstens);
      this.ohne.set(h, grund);
    }
  }

  /** freigeben: idempotent wie im Kern */
  freigeben(hs: Iterable<Handle>) {
    for (const h of hs) this.vergessen(h);
  }

  /** aufraeumen: nur die lebende Menge bleibt */
  behalten(lebend: Iterable<Handle>) {
    const bleibt = new Set(lebend);
    for (const [h, e] of [...this.daten]) {
      if (bleibt.has(h)) continue;
      this.daten.delete(h);
      this.belegt -= groesse(e);
    }
    for (const h of [...this.ohne.keys()]) if (!bleibt.has(h)) this.ohne.delete(h);
    // neu gebaut (die Bereiche je Handle zu verkleinern hieße teilen): danach wieder genau, soweit das Budget reicht
    if (this.ueber.anzahl) this.ueber = this.ueber.nur(bleibt, this.bereicheHoechstens, (h) => this.ueberlauf(h));
    this.freiPruefen();
  }

  /** Ein Handle fällt heraus (freigegeben, verloren, beschädigt) */
  vergessen(h: Handle) {
    const e = this.daten.get(h);
    if (e) {
      this.daten.delete(h);
      this.belegt -= groesse(e);
    }
    this.ohne.delete(h);
    this.ueber.delete(h, this.bereicheHoechstens);
    this.freiPruefen();
  }

  private freiPruefen() {
    if (this.uebergelaufen && this.bytes <= this.grenze * 0.9) this.uebergelaufen = false;
  }

  /** Lebende Handles ohne Daten (mit Grund), aufsteigend – über der Grenze nach dem Zusammenlegen ggf. mehr (Bereiche) */
  ohneDaten(nur?: OhneDaten): Handle[] {
    const aus: Handle[] = [];
    if (nur !== "voll") for (const [h, g] of this.ohne) if (!nur || g === nur) aus.push(h);
    if (!nur || nur === "voll") for (const h of this.ueber) if (this.ueberlauf(h)) aus.push(h);
    return aus.sort((a, b) => a - b);
  }

  /**
   * Wie ohneDaten, nimmt sie aber zugleich heraus: gesammelt, die Verwaltung einmal geleert – je Handle vergessen hieße
   * bei vielen Einzelbereichen je Bereich ein Umkopieren der übrigen (quadratisch, im UI-Faden). Für die
   * Wiederherstellung (alle → verloren) und das Nachholen der Abzüge (nur „voll“, K6 und aufraeumen).
   */
  ohneDatenEntnehmen(nur?: OhneDaten): Handle[] {
    const aus = this.ohneDaten(nur);
    if (!nur || nur === "voll") this.ueber = new Bereiche();
    if (!nur) this.ohne.clear();
    else if (nur !== "voll") for (const [h, g] of this.ohne) if (g === nur) this.ohne.delete(h);
    this.freiPruefen();
    return aus;
  }

  /** Alle Einträge, aufsteigend nach Handle (der neue Kern nimmt Wunschnummern nur ab seinem Zähler) */
  aufsteigend(): [Handle, VorratEintrag][] {
    return [...this.daten].sort(([a], [b]) => a - b);
  }
}

// Menge von Handles als aufsteigende, getrennte Bereiche [von, bis] (je einschließlich, zwischen zwei Bereichen mindestens
// eine Lücke). Der Speicher wächst mit der Zahl der Bereiche, nicht der Handles – und höchstens bis `hoechstens` (das
// Budget des Vorrats). Ist es erreicht, verwaltet die Menge gröber, statt einen Bereich anzulegen:
// - add in eine Lücke: der nähere Nachbar wächst bis h, die Handles dazwischen zählen mit
// - delete mitten aus einem Bereich (eine Teilung): h bleibt stehen und zählt weiter mit
// Mitgezählt ist ein Handle, das freigegeben wurde (die Oberfläche hält es nicht mehr; nach einem Ausfall steht es mit
// in `verloren`) oder das der Vorrat anders führt (Daten, unterwegs, fehler – das gilt dort zuerst). Die Menge enthält so
// immer jedes Handle, das sie genau enthielte, nie weniger.
class Bereiche {
  private von: number[] = [];
  private bis: number[] = [];
  private n = 0;

  get anzahl() { return this.n; } // Handles samt mitgezählten
  get stuecke() { return this.von.length; } // Bereiche

  // erster Bereich, der h enthält oder über h liegt
  private suchen(h: number): number {
    let a = 0, b = this.von.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (this.bis[m] < h) a = m + 1;
      else b = m;
    }
    return a;
  }

  has(h: number): boolean {
    const i = this.suchen(h);
    return i < this.von.length && this.von[i] <= h;
  }

  add(h: number, hoechstens = Infinity) {
    const i = this.suchen(h);
    if (i < this.von.length && this.von[i] <= h) return;
    const links = i > 0 && this.bis[i - 1] === h - 1, rechts = i < this.von.length && this.von[i] === h + 1;
    if (links && rechts) {
      this.bis[i - 1] = this.bis[i];
      this.von.splice(i, 1);
      this.bis.splice(i, 1);
    } else if (links) this.bis[i - 1] = h;
    else if (rechts) this.von[i] = h;
    else if (this.von.length < Math.max(1, hoechstens)) {
      this.von.splice(i, 0, h);
      this.bis.splice(i, 0, h);
    } else {
      // Budget erreicht (es gibt also einen Nachbarn): der mit der kleineren Lücke wächst bis h – ohne ihn zu berühren,
      // sonst wäre links bzw. rechts gesetzt
      const lueckeLinks = i > 0 ? h - this.bis[i - 1] - 1 : Infinity;
      const lueckeRechts = i < this.von.length ? this.von[i] - h - 1 : Infinity;
      if (lueckeLinks <= lueckeRechts) this.bis[i - 1] = h;
      else this.von[i] = h;
      this.n += Math.min(lueckeLinks, lueckeRechts);
    }
    this.n++;
  }

  delete(h: number, hoechstens = Infinity) {
    const i = this.suchen(h);
    if (i >= this.von.length || this.von[i] > h) return;
    const v = this.von[i], b = this.bis[i];
    if (v === b) {
      this.von.splice(i, 1);
      this.bis.splice(i, 1);
    } else if (h === v) this.von[i] = h + 1;
    else if (h === b) this.bis[i] = h - 1;
    else if (this.von.length < hoechstens) {
      this.bis[i] = h - 1;
      this.von.splice(i + 1, 0, h + 1);
      this.bis.splice(i + 1, 0, b);
    } else return; // Budget erreicht: h bleibt im Bereich stehen (zählt mit, siehe oben)
    this.n--;
  }

  /** Nur, was auch in `bleibt` steht und `nimm` erfüllt (aufraeumen) – über die kleinere der beiden Mengen, im Budget */
  nur(bleibt: ReadonlySet<number>, hoechstens: number, nimm: (h: number) => boolean): Bereiche {
    const aus = new Bereiche();
    if (bleibt.size < this.n) for (const h of [...bleibt].sort((a, b) => a - b)) { if (this.has(h) && nimm(h)) aus.add(h, hoechstens); }
    else for (const h of this) if (bleibt.has(h) && nimm(h)) aus.add(h, hoechstens);
    return aus;
  }

  *[Symbol.iterator](): IterableIterator<number> {
    for (let i = 0; i < this.von.length; i++) for (let h = this.von[i]; h <= this.bis[i]; h++) yield h;
  }
}

/** Eigener, genau passender Puffer (eine Ansicht in einen größeren hielte den ganzen fest). Nur für Puffer, die PortKern
 *  selbst gehören (Antworten des Kerns) – einen Puffer des Aufrufers kopiert der Vorrat immer (er darf ihn danach ändern). */
export function kompakt(d: Uint8Array): Uint8Array {
  return d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d : d.slice();
}
