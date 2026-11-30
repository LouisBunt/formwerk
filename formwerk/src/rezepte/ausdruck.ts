// Ausdrücke in Rezepten: rekursiver Abstieg ohne eval und ohne Function – rein, ohne Kern.
//
// Grammatik (Dezimalpunkt; Komma oder Semikolon trennt Argumente):
//   ausdruck = summe ; summe = produkt { ("+" | "-") produkt } ; produkt = vorzeichen { ("*" | "/") vorzeichen }
//   vorzeichen = ("-" | "+") vorzeichen | atom ; atom = zahl | "pi" | name | funktion "(" ausdruck {"," ausdruck} ")" | "(" ausdruck ")"
//   funktionen: min max abs round sqrt ; zahl: 12, 12.5, .5, 5. (wie zahlLesen in befehle/rahmen.ts, nur ohne Dezimalkomma)
//   „−“ (U+2212), „×“ und „÷“ gelten wie in zahlLesen als -, * und /. Literale und Ergebnisse höchstens 1e15 (WERT_MAX).
// In Werten steht ein Ausdruck als "${…}": ein ganzer Wert "${innenbreite+2*wand}" wird eine Zahl, im Text
// ("@${-innenbreite/2},0,4") wird er mit Dezimalpunkt eingesetzt. Unbekannter Name, Division durch 0, Syntaxfehler und ein
// nicht endliches Ergebnis werfen AusdruckFehler – mit dem Parameternamen und einem Vorschlag, wo es einen gibt.

import { tr } from "../sprache/sprache.ts";

export const AUSDRUCK_MAX = 500; // Zeichen je Ausdruck
const TIEFE_MAX = 40;
export const WERT_MAX = 1e15; // Betrag je Literal und Ergebnis – zahlText bleibt damit ohne Exponent
export const WERT_TIEFE_MAX = 64; // Verschachtelung eines JSON-Werts in wertAuswerten/wertNamen

export type AusdruckArt = "syntax" | "name" | "null" | "zahl" | "funktion";

export class AusdruckFehler extends Error {
  readonly art: AusdruckArt;
  readonly bezeichner?: string; // der betroffene Name (Parameter oder Funktion)
  readonly vorschlag?: string;
  readonly ausdruck: string;
  constructor(art: AusdruckArt, text: string, ausdruck: string, mehr: { name?: string; vorschlag?: string } = {}) {
    super(text);
    this.name = "AusdruckFehler";
    this.art = art;
    this.ausdruck = ausdruck;
    if (mehr.name !== undefined) this.bezeichner = mehr.name;
    if (mehr.vorschlag !== undefined) this.vorschlag = mehr.vorschlag;
  }
}

export const KONSTANTEN: Readonly<Record<string, number>> = Object.freeze({ pi: Math.PI });
export const FUNKTIONEN: Readonly<Record<string, { min: number; max: number; f: (a: number[]) => number }>> = Object.freeze({
  min: { min: 1, max: 20, f: (a) => Math.min(...a) },
  max: { min: 1, max: 20, f: (a) => Math.max(...a) },
  abs: { min: 1, max: 1, f: (a) => Math.abs(a[0]!) },
  round: { min: 1, max: 2, f: (a) => (a.length === 1 ? Math.round(a[0]!) : Math.round(a[0]! * 10 ** a[1]!) / 10 ** a[1]!) },
  sqrt: { min: 1, max: 1, f: (a) => Math.sqrt(a[0]!) },
});

// Zahl als Text für das Einsetzen: Dezimalpunkt, höchstens 9 Nachkommastellen, nie Exponent
export function zahlText(n: number): string {
  if (Math.abs(n) >= 1e21) return BigInt(n).toString(); // toFixed schaltet ab 1e21 auf Exponent; so groß ist n ganzzahlig
  const t = n.toFixed(9).replace(/0+$/, "").replace(/\.$/, "");
  return t === "-0" ? "0" : t;
}

// Levenshtein für „meintest du …“
function abstand(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}
export function aehnlichster(name: string, kandidaten: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const k of kandidaten) {
    const d = abstand(name.toLowerCase(), k.toLowerCase());
    // mindestens ein Zeichen gleich – sonst wäre bei Namen aus einem Buchstaben jeder andere „nah“
    const nah = (d <= Math.max(1, Math.floor(Math.max(name.length, k.length) / 3)) && d < Math.max(name.length, k.length)) || k.startsWith(name) || name.startsWith(k);
    if (nah && d < bestD) (best = k), (bestD = d);
  }
  return best;
}

type Knoten =
  | { t: "zahl"; v: number }
  | { t: "name"; n: string; pos: number }
  | { t: "neg"; a: Knoten }
  | { t: "bin"; op: "+" | "-" | "*" | "/"; a: Knoten; b: Knoten; pos: number }
  | { t: "fn"; n: string; args: Knoten[]; pos: number };

// Typografische Zeichen wie zahlLesen: je ein UTF-16-Zeichen, die Fehlerpositionen bleiben also richtig
const normal = (t: string) => t.replaceAll("−", "-").replaceAll("×", "*").replaceAll("÷", "/");

function lesen(roh: string): Knoten {
  if (roh.length > AUSDRUCK_MAX) throw new AusdruckFehler("syntax", tr`Ausdruck über ${AUSDRUCK_MAX} Zeichen`, roh.slice(0, 40));
  const text = normal(roh);
  let i = 0;
  const fehler = (was: string): never => {
    throw new AusdruckFehler("syntax", tr`„${roh}“: ${was} bei Zeichen ${i + 1}`, roh);
  };
  const leer = () => {
    while (i < text.length && /\s/.test(text[i]!)) i++;
  };
  const atom = (tiefe: number): Knoten => {
    if (tiefe > TIEFE_MAX) fehler(tr("zu tief verschachtelt"));
    leer();
    const c = text[i];
    if (c === "(") {
      i++;
      const k = summe(tiefe + 1);
      leer();
      if (text[i] !== ")") fehler("„)“ fehlt");
      i++;
      return k;
    }
    const zahl = /^(?:\d+\.?\d*|\.\d+)/.exec(text.slice(i));
    if (zahl) {
      const v = Number.parseFloat(zahl[0]);
      if (!(Math.abs(v) <= WERT_MAX)) throw new AusdruckFehler("zahl", tr`„${roh}“: Zahl zu groß bei Zeichen ${i + 1} (höchstens ${WERT_MAX})`, roh);
      i += zahl[0].length;
      return { t: "zahl", v };
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i));
    if (name) {
      const pos = i;
      i += name[0].length;
      leer();
      if (text[i] === "(") {
        i++;
        const args: Knoten[] = [];
        leer();
        if (text[i] === ")") i++;
        else
          for (;;) {
            args.push(summe(tiefe + 1));
            leer();
            if (text[i] === "," || text[i] === ";") {
              i++;
              continue;
            }
            if (text[i] !== ")") fehler("„)“ fehlt");
            i++;
            break;
          }
        return { t: "fn", n: name[0], args, pos };
      }
      return { t: "name", n: name[0], pos };
    }
    return fehler(c === undefined ? tr("Ausdruck endet zu früh") : tr`unerwartet „${c}“`);
  };
  const vorzeichen = (tiefe: number): Knoten => {
    leer();
    if (text[i] === "-") {
      i++;
      return { t: "neg", a: vorzeichen(tiefe + 1) };
    }
    if (text[i] === "+") {
      i++;
      return vorzeichen(tiefe + 1);
    }
    return atom(tiefe);
  };
  const produkt = (tiefe: number): Knoten => {
    let k = vorzeichen(tiefe);
    for (leer(); text[i] === "*" || text[i] === "/"; leer()) {
      const pos = i;
      const op = text[i++] as "*" | "/";
      k = { t: "bin", op, a: k, b: vorzeichen(tiefe), pos };
    }
    return k;
  };
  const summe = (tiefe: number): Knoten => {
    let k = produkt(tiefe);
    for (leer(); text[i] === "+" || text[i] === "-"; leer()) {
      const pos = i;
      const op = text[i++] as "+" | "-";
      k = { t: "bin", op, a: k, b: produkt(tiefe), pos };
    }
    return k;
  };
  const k = summe(0);
  leer();
  if (i < text.length) fehler(tr`unerwartet „${text[i]}“`);
  return k;
}

// Welche Namen kommen vor (Parameter; ohne Konstanten und Funktionen)? Für die Prüfung beim Anlegen.
export function ausdruckNamen(text: string): string[] {
  const aus = new Set<string>();
  const gehen = (k: Knoten) => {
    if (k.t === "name") {
      if (!Object.hasOwn(KONSTANTEN, k.n)) aus.add(k.n);
    } else if (k.t === "neg") gehen(k.a);
    else if (k.t === "bin") (gehen(k.a), gehen(k.b));
    else if (k.t === "fn") k.args.forEach(gehen);
  };
  gehen(lesen(text));
  return [...aus];
}

export function ausdruckAuswerten(text: string, werte: Readonly<Record<string, number>>): number {
  const baum = lesen(text);
  const rechnen = (k: Knoten): number => {
    switch (k.t) {
      case "zahl":
        return k.v;
      case "name": {
        if (Object.hasOwn(KONSTANTEN, k.n)) return KONSTANTEN[k.n]!;
        if (Object.hasOwn(werte, k.n)) return werte[k.n]!;
        if (Object.hasOwn(FUNKTIONEN, k.n)) throw new AusdruckFehler("name", tr`„${k.n}“ ist eine Funktion – ${k.n}(…) in „${text}“`, text, { name: k.n });
        const namen = Object.keys(werte);
        const v = aehnlichster(k.n, [...namen, ...Object.keys(KONSTANTEN)]);
        const bekannt = namen.length ? tr` – bekannt: ${namen.slice(0, 8).join(", ")}${namen.length > 8 ? tr` … (+${namen.length - 8} weitere)` : ""}` : "";
        throw new AusdruckFehler("name", tr`Unbekannter Name „${k.n}“ in „${text}“${v ? tr` – meintest du „${v}“?` : bekannt}`, text, { name: k.n, ...(v && { vorschlag: v }) });
      }
      case "neg":
        return -rechnen(k.a);
      case "bin": {
        const a = rechnen(k.a);
        const b = rechnen(k.b);
        if (k.op === "+") return a + b;
        if (k.op === "-") return a - b;
        if (k.op === "*") return a * b;
        if (b === 0) throw new AusdruckFehler("null", tr`Division durch 0 in „${text}“`, text);
        return a / b;
      }
      case "fn": {
        const f = Object.hasOwn(FUNKTIONEN, k.n) ? FUNKTIONEN[k.n] : undefined;
        if (!f) {
          if (Object.hasOwn(werte, k.n)) throw new AusdruckFehler("funktion", tr`„${k.n}“ ist ein Parameter, keine Funktion – fehlt ein „*“? (in „${text}“)`, text, { name: k.n });
          const v = aehnlichster(k.n, Object.keys(FUNKTIONEN));
          throw new AusdruckFehler("funktion", tr`Unbekannte Funktion „${k.n}“ in „${text}“ – erlaubt: ${Object.keys(FUNKTIONEN).join(", ")}${v ? tr` (meintest du „${v}“?)` : ""}`, text, { name: k.n, ...(v && { vorschlag: v }) });
        }
        if (k.args.length < f.min || k.args.length > f.max) throw new AusdruckFehler("funktion", tr`„${k.n}“ nimmt ${f.min === f.max ? f.min : tr`${f.min} bis ${f.max}`} Argument(e), hier ${k.args.length}`, text, { name: k.n });
        const a = k.args.map(rechnen);
        if (k.n === "round" && a.length === 2 && !(Number.isInteger(a[1]) && Math.abs(a[1]!) <= 15)) throw new AusdruckFehler("funktion", tr`„round“: Stellen ganzzahlig von −15 bis 15, hier ${a[1]} (in „${text}“)`, text, { name: "round" });
        const r = f.f(a);
        if (k.n === "sqrt" && Number.isNaN(r)) throw new AusdruckFehler("zahl", tr`Wurzel aus einer negativen Zahl in „${text}“`, text);
        return r;
      }
    }
  };
  const r = rechnen(baum);
  if (!Number.isFinite(r)) throw new AusdruckFehler("zahl", tr`„${text}“ ergibt keine endliche Zahl`, text);
  if (Math.abs(r) > WERT_MAX) throw new AusdruckFehler("zahl", tr`„${text}“: Wert zu groß (höchstens ${WERT_MAX})`, text);
  return r;
}

// ── Werte mit ${…} ───────────────────────────────────────────────────────────────────────────────────────

export const hatAusdruck = (x: unknown): x is string => typeof x === "string" && x.includes("${");

// Ausschnitt um ein „${“ für Meldungen – ein Wert kann bis 256 KB lang sein
const ausschnitt = (t: string, von: number) => (t.length <= 80 ? t : `${von > 20 ? "…" : ""}${t.slice(Math.max(0, von - 20), von + 60)}…`);
const klammerFehlt = (t: string, von: number) => {
  const a = ausschnitt(t, von);
  return new AusdruckFehler("syntax", tr`„${a}“: „}“ fehlt hinter „\${“`, a);
};
const zuTief = () => new AusdruckFehler("syntax", tr`Wert zu tief verschachtelt (höchstens ${WERT_TIEFE_MAX} Ebenen)`, "");

// Ein Text mit ${…}: ganz ein Ausdruck → Zahl, sonst Text mit eingesetzten Zahlen
export function textAuswerten(text: string, werte: Readonly<Record<string, number>>): number | string {
  const ganz = /^\s*\$\{([^{}]*)\}\s*$/.exec(text);
  if (ganz) return ausdruckAuswerten(ganz[1]!, werte);
  let aus = "";
  let i = 0;
  for (;;) {
    const von = text.indexOf("${", i);
    if (von < 0) {
      aus += text.slice(i);
      break;
    }
    const bis = text.indexOf("}", von);
    if (bis < 0) throw klammerFehlt(text, von);
    aus += text.slice(i, von) + zahlText(ausdruckAuswerten(text.slice(von + 2, bis), werte));
    i = bis + 1;
  }
  return aus;
}

// Alle Texte mit ${…} in einem JSON-Wert auswerten (tief, ohne die Eingabe zu ändern). `pfad` nur für Meldungen.
export function wertAuswerten<T>(x: T, werte: Readonly<Record<string, number>>, tiefe = 0): T {
  if (typeof x === "string") return (hatAusdruck(x) ? textAuswerten(x, werte) : x) as T;
  if (x && typeof x === "object" && tiefe >= WERT_TIEFE_MAX) throw zuTief();
  if (Array.isArray(x)) return x.map((y) => wertAuswerten(y, werte, tiefe + 1)) as T;
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, wertAuswerten(v, werte, tiefe + 1)])) as T;
  return x;
}

// Namen aller ${…} in einem JSON-Wert (für die Prüfung beim Anlegen); wirft bei Syntaxfehlern
export function wertNamen(x: unknown, aus = new Set<string>(), tiefe = 0): Set<string> {
  if (typeof x === "string") {
    let i = 0;
    for (;;) {
      const von = x.indexOf("${", i);
      if (von < 0) break;
      const bis = x.indexOf("}", von);
      if (bis < 0) throw klammerFehlt(x, von);
      for (const n of ausdruckNamen(x.slice(von + 2, bis))) aus.add(n);
      i = bis + 1;
    }
  } else if (x && typeof x === "object" && tiefe >= WERT_TIEFE_MAX) throw zuTief();
  else if (Array.isArray(x)) for (const y of x) wertNamen(y, aus, tiefe + 1);
  else if (x && typeof x === "object") for (const v of Object.values(x)) wertNamen(v, aus, tiefe + 1);
  return aus;
}
