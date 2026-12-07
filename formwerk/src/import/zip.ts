// Zip-Container sicher lesen – 3MF, Formwerk-Projekte und gezippte AMF kommen oft aus dem Netz. Gelesen wird erst nur
// das Inhaltsverzeichnis am Dateiende; entpackt wird ein Eintrag erst, wenn ein Leser ihn verlangt (lesen), und nur
// einmal. Bevor etwas entpackt wird, prüft das Verzeichnis:
//   · jeder Eintrag höchstens ZIP_EINTRAG_MAX, ein großer Eintrag (über ZIP_VERHAELTNIS_AB) höchstens
//     ZIP_VERHAELTNIS_MAX-mal so groß wie gepackt – Formwerks eigene JSON-Einträge (ZIP_JSON_EINTRAEGE) höchstens
//     ZIP_VERHAELTNIS_JSON_MAX-mal;
//   · alles zusammen, was ein Leser entpackt, höchstens das ZIP_GESAMT_FAKTOR-Fache der Datei (mindestens
//     ZIP_GESAMT_SOCKEL) und nie mehr als ZIP_GESAMT_MAX – gezählt wird die Größe, die das Verzeichnis nennt, vor dem
//     Anlegen des Speichers dafür, auch wenn das Entpacken danach scheitert;
//   · höchstens ZIP_EINTRAEGE_MAX Einträge;
//   · kein Eintrag teilt seine Daten mit einem anderen (überlappende Bereiche, gleicher Versatz): so bläht eine
//     „Zip-Bombe“ eine Datei von 65 KB auf Gigabytes auf, weil jeder Eintrag denselben gepackten Block nennt.
// Beim Entpacken bricht der Leser ab, sobald mehr herauskommt, als das Verzeichnis angibt (gestückelt, damit das
// Zuviel klein bleibt), und hört am Ende des gepackten Stroms auf – eine falsche Angabe oder Füllbytes hinter dem Strom
// kosten so weder Speicher noch Rechenzeit; ein Strom, der vor seinem Ende weit mehr Bytes braucht, als er liefert
// (leere Blöcke), ist kaputt. Jeder Verstoß ist ein ZipFehler mit einem Text für Menschen, kein Einfrieren der
// Oberfläche.
//
// Warum diese Grenzen:
//   ZIP_EINTRAG_MAX 512 MiB: Texte (Modell-XML, Projekt-JSON, Verlauf) werden zu einer JavaScript-Zeichenkette, und die
//     darf höchstens 2^29 − 24 Zeichen lang sein (V8, in Node wie in Electron) – ein größerer Text-Eintrag ließe sich
//     ohnehin nicht lesen. Binär (B-Rep, Netzkörper „netz-f32“, 18 Byte je Dreieck) reicht das für ≈ 29 Mio. Dreiecke,
//     mehr als die größte STL, die der Import annimmt (1 GB ≈ 21,5 Mio. Dreiecke).
//   ZIP_VERHAELTNIS_MAX 100 (Einträge über 1 MiB): gemessen an 242 echten 3MF (Slicer und Formwerk samt den Vorlagen,
//     4 304 Einträge) packt sich kein Eintrag über 1 MiB stärker als 10,2-fach (Modell-XML; Projekt-JSON 9, B-Rep 7,3,
//     Netze 3,4, Vorschaubild 1,1); Deflate erreicht bis 1 032-fach – ein Eintrag aus Leerzeichen oder Nullen bläht
//     400 KB auf 400 MB auf. Kleine Einträge bleiben frei: dort ist das Verhältnis zufällig.
//   ZIP_VERHAELTNIS_JSON_MAX 400 für Formwerks eigene JSON-Einträge (Metadata/formwerk.json, Formwerk/verlauf.json):
//     Ein Projekt mit vielen gleichen Teilen (Duplizieren: gleiche Stelle, ein Shape, dieselben Tags) ist ein Datensatz
//     vieler Wiederholungen. Gemessen an 2 000 Duplikaten: projektSchreiben mit einem Scharnier-Teil 120-fach, die
//     Erzeuger-Teile der Vorlagen bis 129-fach – ohne Einrückung nicht weniger (ebenfalls bis 129-fach): Deflate packt sich
//     wiederholende Datensätze bis rund 100–200-fach (je Wiederholung von 258 Byte bleiben einige Bit für Länge und
//     Abstand), egal wie das JSON formatiert ist. Ohne Einrückung zu schreiben, hilft darum nicht. Erst Läufe aus einem
//     Zeichen erreichen 1 032-fach – die bleiben abgelehnt. Was ein solcher Eintrag kosten kann, begrenzt ohnehin die
//     Gesamtgrenze (64 MiB unter 1,34 MB, sonst das 50-Fache der Datei).
//   ZIP_GESAMT_FAKTOR 50, ZIP_GESAMT_SOCKEL 64 MiB: dieselben Dateien entpacken (nur, was die Leser brauchen) höchstens
//     9,5-mal ihre Größe (Median 5,8); unter 1,34 MB, wo der Sockel gilt, höchstens 7,3 MiB. Das Fünf- bzw.
//     Neunfache bleibt frei; eine Datei von 2 MB entpackt damit höchstens 100 MB statt bis zu 2 GiB.
//   ZIP_GESAMT_MAX 2 GiB: Der Hauptprozess liest Dateien bis 1 GB; die größte echte Summe ist 213 MiB (aus 37 MiB).
//   ZIP_EINTRAEGE_MAX 65 535: die Grenze des klassischen Zip-Verzeichnisses – mehr schreibt Formwerk (fflate) nicht,
//     Slicer schreiben einige Dutzend.

import { Inflate, strFromU8 } from "fflate";
import { gebiet, tr } from "../sprache/sprache.ts";

export const ZIP_EINTRAG_MAX = 512 * 1024 * 1024;
export const ZIP_GESAMT_MAX = 2 * 1024 * 1024 * 1024;
export const ZIP_GESAMT_FAKTOR = 50;
export const ZIP_GESAMT_SOCKEL = 64 * 1024 * 1024;
export const ZIP_VERHAELTNIS_MAX = 100;
export const ZIP_VERHAELTNIS_AB = 1024 * 1024;
export const ZIP_VERHAELTNIS_JSON_MAX = 400;
export const ZIP_JSON_EINTRAEGE: ReadonlySet<string> = new Set(["Metadata/formwerk.json", "Formwerk/verlauf.json"]);
export const ZIP_EINTRAEGE_MAX = 65_535;

// art: kaputt – keine lesbare Zip-Struktur oder ein beschädigter Eintrag (Code ungueltige_eingabe); grenze – zu groß
// oder so gebaut, dass sie aufbläht (Code zu_gross)
export class ZipFehler extends Error {
  readonly art: "kaputt" | "grenze";
  readonly code: "ungueltige_eingabe" | "zu_gross";
  constructor(text: string, art: "kaputt" | "grenze") {
    super(text);
    this.art = art;
    this.code = art === "grenze" ? "zu_gross" : "ungueltige_eingabe";
  }
}

// Nur für Tests kleiner als die Vorgaben; was fehlt, gilt wie vorgegeben
export interface ZipGrenzen {
  eintrag: number;
  gesamt: number;
  gesamtFaktor?: number;
  gesamtSockel?: number;
  verhaeltnis?: number;
  verhaeltnisJson?: number; // für ZIP_JSON_EINTRAEGE
}

export interface ZipArchiv {
  readonly namen: readonly string[]; // alle Einträge in der Reihenfolge des Verzeichnisses (Ordner enden auf „/“)
  hat(name: string): boolean;
  // entpackt (geprüft, beim zweiten Mal aus dem Speicher); undefined: den Eintrag gibt es nicht
  lesen(name: string): Uint8Array | undefined;
}

interface Eintrag {
  name: string;
  flags: number;
  methode: number;
  gepackt: number;
  roh: number;
  lokal: number; // Versatz des lokalen Kopfs
  daten: number; // Beginn der gepackten Daten
  doppelt: boolean;
  inhalt?: Uint8Array;
}

const SIG_ENDE = 0x06054b50;
const SIG_ENDE64 = 0x06064b50;
const SIG_ORT64 = 0x07064b50;
const SIG_ZENTRAL = 0x02014b50;
const SIG_LOKAL = 0x04034b50;
const VOLL32 = 0xffffffff;
const BLOCK_MAX = 65536; // gepackte Bytes je Schritt beim Entpacken
const FAKTOR_MAX = 1032; // Deflate liefert je gepacktem Byte höchstens so viele Bytes
const LEER_MAX = 65536; // gepackte Bytes, die ein Strom vor dem Ende mehr brauchen darf als das Doppelte seines Inhalts

const zahl = (n: number) => n.toLocaleString(gebiet());
const groesse = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toLocaleString(gebiet(), { maximumFractionDigits: 1 })} GB` : `${zahl(Math.max(1, Math.round(b / 1024 ** 2)))} MB`);
const AUFGEBLAEHT = tr("Die Datei ist beschädigt oder absichtlich so gebaut, dass sie beim Öffnen den Speicher füllt.");

/**
 * Öffnet einen Zip-Container: liest und prüft das Inhaltsverzeichnis, entpackt noch nichts.
 * `wo`: wie die Datei in Meldungen heißt, schon mit Anführungszeichen („„halter.3mf““) oder als „Die Datei“.
 * `grenzen`: nur für Tests kleiner als die Vorgaben.
 */
export function zipOeffnen(d: Uint8Array, wo: string, grenzen: ZipGrenzen = { eintrag: ZIP_EINTRAG_MAX, gesamt: ZIP_GESAMT_MAX }): ZipArchiv {
  const kaputt = (grund: string) => new ZipFehler(tr`${wo} ist kein lesbares ZIP (beschädigt oder abgeschnitten: ${grund})`, "kaputt");
  let verzeichnis: { eintraege: Map<string, Eintrag>; namen: string[] };
  try {
    verzeichnis = verzeichnisLesen(d, wo, kaputt);
  } catch (f) {
    // Jeder Lesefehler im Verzeichnis (auch ein Versatz, den keine Prüfung abfängt) ist „kein lesbares ZIP“
    if (f instanceof ZipFehler) throw f;
    throw kaputt(tr("das Inhaltsverzeichnis ist unvollständig"));
  }
  const { eintraege, namen } = verzeichnis;
  // Was alles zusammen entpacken darf: das Vielfache der Datei, mindestens der Sockel, höchstens die feste Grenze
  const gesamt = Math.min(grenzen.gesamt, Math.max(grenzen.gesamtSockel ?? ZIP_GESAMT_SOCKEL, (grenzen.gesamtFaktor ?? ZIP_GESAMT_FAKTOR) * d.byteLength));
  const verhaeltnisFuer = (name: string) => (ZIP_JSON_EINTRAEGE.has(name) ? (grenzen.verhaeltnisJson ?? ZIP_VERHAELTNIS_JSON_MAX) : (grenzen.verhaeltnis ?? ZIP_VERHAELTNIS_MAX));
  let summe = 0; // entpackt oder versucht
  return {
    namen,
    hat: (name) => eintraege.has(name),
    lesen(name) {
      const e = eintraege.get(name);
      if (!e) return undefined;
      if (e.inhalt) return e.inhalt;
      const beschaedigt = (was: string) => new ZipFehler(tr`${wo} ist beschädigt: „${name}“ ${was}.`, "kaputt");
      if (e.doppelt) throw beschaedigt(tr("steht mehrmals darin"));
      if (e.flags & 0x1) throw new ZipFehler(tr`${wo} lässt sich nicht lesen: „${name}“ ist verschlüsselt.`, "kaputt");
      if (e.roh > grenzen.eintrag) throw new ZipFehler(tr`${wo} lässt sich nicht lesen: „${name}“ darin wäre entpackt ${groesse(e.roh)} groß – höchstens ${groesse(grenzen.eintrag)} gehen. ${AUFGEBLAEHT}`, "grenze");
      const verhaeltnis = verhaeltnisFuer(name);
      if (e.roh > ZIP_VERHAELTNIS_AB && e.roh > verhaeltnis * e.gepackt) {
        throw new ZipFehler(tr`${wo} lässt sich nicht lesen: „${name}“ darin wäre entpackt ${zahl(Math.floor(e.roh / Math.max(1, e.gepackt)))}-mal so groß wie gepackt – höchstens ${zahl(verhaeltnis)}-mal gehen. ${AUFGEBLAEHT}`, "grenze");
      }
      if (summe + e.roh > gesamt) {
        const wofuer = gesamt < grenzen.gesamt ? tr("aus einer Datei dieser Größe") : tr("aus einer Datei");
        throw new ZipFehler(tr`${wo} lässt sich nicht lesen: Entpackt wären es mehr als ${groesse(gesamt)} – so viel liest Formwerk ${wofuer} nicht. ${AUFGEBLAEHT}`, "grenze");
      }
      summe += e.roh; // vor dem Entpacken: auch ein Versuch, der scheitert, hat gekostet
      let inhalt: Uint8Array;
      if (e.methode === 0) {
        if (e.gepackt !== e.roh) throw beschaedigt(tr("hat eine falsche Größenangabe"));
        inhalt = d.slice(e.daten, e.daten + e.roh);
      } else if (e.methode === 8) {
        inhalt = entpacken(d.subarray(e.daten, e.daten + e.gepackt), e.roh, beschaedigt);
      } else throw new ZipFehler(tr`${wo} lässt sich nicht lesen: „${name}“ ist mit einem unbekannten Verfahren gepackt (${e.methode}).`, "kaputt");
      e.inhalt = inhalt;
      return inhalt;
    },
  };
}

function verzeichnisLesen(d: Uint8Array, wo: string, kaputt: (grund: string) => ZipFehler): { eintraege: Map<string, Eintrag>; namen: string[] } {
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const u16 = (o: number) => dv.getUint16(o, true);
  const u32 = (o: number) => dv.getUint32(o, true);
  const u64 = (o: number) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 2 ** 32;
  const passt = (o: number, n: number) => o >= 0 && o + n <= d.byteLength;

  // Ende des Verzeichnisses: von hinten suchen (dahinter höchstens ein Kommentar von 64 KB)
  let ende = -1;
  for (let i = d.byteLength - 22; i >= 0 && i >= d.byteLength - 22 - 0xffff; i--) {
    if (u32(i) === SIG_ENDE) {
      ende = i;
      break;
    }
  }
  if (ende < 0) throw kaputt(tr("das Inhaltsverzeichnis fehlt"));
  let anzahl = u16(ende + 10);
  let vzStart = u32(ende + 16);
  // Zip64: Verweis direkt vor dem Ende, dort Zahl und Ort des Verzeichnisses in 64 Bit
  if (ende >= 20 && u32(ende - 20) === SIG_ORT64) {
    const z = u64(ende - 12);
    if (passt(z, 56) && u32(z) === SIG_ENDE64) {
      anzahl = u64(z + 32);
      vzStart = u64(z + 48);
    }
  }
  if (anzahl > ZIP_EINTRAEGE_MAX) throw new ZipFehler(tr`${wo} lässt sich nicht lesen: Sie enthält ${zahl(anzahl)} Dateien – höchstens ${zahl(ZIP_EINTRAEGE_MAX)} gehen. ${AUFGEBLAEHT}`, "grenze");
  // Die Größe des Verzeichnisses im Ende-Satz bleibt ungelesen (wie bei fflate): die Einträge müssen vor dem Ende liegen
  if (vzStart > ende) throw kaputt(tr("das Inhaltsverzeichnis liegt außerhalb der Datei"));

  const eintraege = new Map<string, Eintrag>();
  const namen: string[] = [];
  const alle: Eintrag[] = [];
  let p = vzStart;
  for (let i = 0; i < anzahl; i++) {
    if (p + 46 > ende || u32(p) !== SIG_ZENTRAL) throw kaputt(tr("das Inhaltsverzeichnis ist unvollständig"));
    const flags = u16(p + 8);
    const methode = u16(p + 10);
    let gepackt = u32(p + 20);
    let roh = u32(p + 24);
    const nameLaenge = u16(p + 28);
    const zusatzLaenge = u16(p + 30);
    const kommentarLaenge = u16(p + 32);
    let lokal = u32(p + 42);
    const zusatz = p + 46 + nameLaenge;
    if (zusatz + zusatzLaenge + kommentarLaenge > ende) throw kaputt(tr("das Inhaltsverzeichnis ist unvollständig"));
    const name = strFromU8(d.subarray(p + 46, zusatz), !(flags & 0x800));
    // Zip64-Zusatz (Kennung 1): die 64-Bit-Werte für jedes Feld, das 0xFFFFFFFF trägt, in fester Reihenfolge – gelesen
    // nur innerhalb des Zusatzfelds, auch wenn die Kennung eine größere Länge angibt
    if (roh === VOLL32 || gepackt === VOLL32 || lokal === VOLL32) {
      for (let z = zusatz; z + 4 <= zusatz + zusatzLaenge; z += 4 + u16(z + 2)) {
        if (u16(z) !== 1) continue;
        const feldEnde = Math.min(z + 4 + u16(z + 2), zusatz + zusatzLaenge);
        let w = z + 4;
        const naechster = () => {
          if (w + 8 > feldEnde) throw kaputt(tr`„${name}“: Zip64-Angaben fehlen`);
          return u64((w += 8) - 8);
        };
        if (roh === VOLL32) roh = naechster();
        if (gepackt === VOLL32) gepackt = naechster();
        if (lokal === VOLL32) lokal = naechster();
        break;
      }
    }
    // Lokaler Kopf: Name und Zusatz können anders lang sein als im Verzeichnis – die Daten beginnen dahinter
    if (!passt(lokal, 30) || lokal + 30 > vzStart || u32(lokal) !== SIG_LOKAL) throw kaputt(tr`„${name}“: Eintrag kaputt`);
    const daten = lokal + 30 + u16(lokal + 26) + u16(lokal + 28);
    if (daten + gepackt > vzStart) throw kaputt(tr`„${name}“: Eintrag abgeschnitten`);
    const e: Eintrag = { name, flags, methode, gepackt, roh, lokal, daten, doppelt: false };
    const schon = eintraege.get(name);
    if (schon) schon.doppelt = true;
    else eintraege.set(name, e);
    namen.push(name);
    alle.push(e);
    p = zusatz + zusatzLaenge + kommentarLaenge;
  }
  // Keine zwei Einträge in denselben Bytes: nach Versatz sortiert beginnt jeder erst hinter den Daten des vorigen
  const nachOrt = [...alle].sort((a, b) => a.lokal - b.lokal);
  for (let i = 1; i < nachOrt.length; i++) {
    if (nachOrt[i].lokal < nachOrt[i - 1].daten + nachOrt[i - 1].gepackt) {
      throw new ZipFehler(tr`${wo} lässt sich nicht lesen: Mehrere Dateien darin teilen sich dieselben Daten. ${AUFGEBLAEHT}`, "grenze");
    }
  }
  return { eintraege, namen };
}

// Deflate entpacken, höchstens `roh` Bytes, und genau so viele verlangen. Der Speicher für das Ergebnis entsteht mit
// den ersten Bytes: ein Strom, der gleich scheitert, legt nichts an.
function entpacken(gepackt: Uint8Array, roh: number, beschaedigt: (was: string) => ZipFehler): Uint8Array {
  let aus: Uint8Array | null = null;
  let pos = 0;
  let kaputt = false;
  try {
    pos = deflateHoechstens(gepackt, roh, (stueck, an) => (aus ??= new Uint8Array(roh)).set(stueck, an));
  } catch {
    kaputt = true;
  }
  if (kaputt) throw beschaedigt(tr("lässt sich nicht entpacken"));
  if (pos < 0) throw beschaedigt(tr("ist entpackt größer als angegeben"));
  if (pos !== roh) throw beschaedigt(tr("ist entpackt kleiner als angegeben"));
  return aus ?? new Uint8Array(roh);
}

/**
 * Einen Deflate-Strom (ohne Kopf) entpacken, aber höchstens `max` Bytes: gestückelt, damit ein Strom, der mehr liefert,
 * nach wenigen Stücken abbricht (je Stück kommen höchstens FAKTOR_MAX-mal so viele Bytes heraus, wie hineingehen) –
 * Rechenzeit und Speicher bleiben bei `max` plus einem Stück. Kleine Angaben bekommen kleine Stücke, sonst entpackte schon
 * das erste bis zu 66 MB. Am Ende des Stroms (letzter Block fertig) ist Schluss: was dahinter in `gepackt` steht, liest
 * wie fflate (inflateSync) und der FBX-Lader niemand – nachgeschoben kopierte fflate es bei jedem Stück ganz um
 * (quadratisch: 8 MB Füllbytes hinter einem kleinen Strom kosteten 9 s). Vor dem Ende liefert ein Strom je gepacktem
 * Byte fast ein Byte (fester Code höchstens 9 Bit je Byte, gespeicherte Blöcke 5 Byte je 64 KB): braucht er mehr als
 * das Doppelte dessen, was er geliefert hat, und 64 KB, ist er kaputt – leere Blöcke (10 Bit, liefern nichts) kosteten
 * sonst Rechenzeit je Byte (64 MB: 2,4 s). Liefert die entpackte Länge, −1, wenn der Strom mehr als `max` Bytes ergäbe;
 * ein kaputter Strom wirft. `stueck` bekommt die Bytes mit ihrem Versatz (ohne: nur zählen).
 */
export function deflateHoechstens(gepackt: Uint8Array, max: number, stueck?: (d: Uint8Array, an: number) => void): number {
  let pos = 0;
  let zuViel = false;
  const strom = new Inflate((d) => {
    if (zuViel) return;
    if (d.length > max - pos) {
      zuViel = true;
      return;
    }
    stueck?.(d, pos);
    pos += d.length;
  });
  // Das Ende des Stroms führt fflate in seinem Zustand: f – der letzte Block ist erreicht, l – ein Block ist noch offen.
  // Fehlt der Zustand (andere fflate-Fassung), läuft das Entpacken wie zuvor bis zum Ende der Daten; der Härtetest
  // (Füllbytes hinter dem Strom) zeigt das an.
  const zustand = (strom as unknown as { s?: { f?: number; l?: unknown } }).s;
  const zuEnde = () => !!zustand?.f && !zustand.l;
  for (let i = 0; i < gepackt.length && !zuViel && !zuEnde(); ) {
    const n = Math.min(BLOCK_MAX, Math.max(1024, Math.ceil((max - pos) / FAKTOR_MAX)));
    const bis = Math.min(gepackt.length, i + n);
    strom.push(gepackt.subarray(i, bis), bis === gepackt.length);
    i = bis;
    if (!zuViel && !zuEnde() && i > 2 * pos + LEER_MAX) throw new Error(tr("Deflate: der Strom braucht weit mehr Bytes, als er liefert"));
  }
  return zuViel ? -1 : pos;
}
