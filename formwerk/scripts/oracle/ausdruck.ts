// Formeln in den Sollwerten der Referenzteile-Prüfung (Oracle, tests/oracle/*/erwartet.json): ein Sollwert darf eine
// Zahl oder ein Ausdruck sein – „a*b*c - pi*r^2*c“ –, damit die Formel selbst im Fall steht und nichts aus einem
// Ergebnis abgeschrieben wird. Rekursiver Abstieg ohne eval/Function; rein.
//
// Grammatik: summe = produkt {(+|-) produkt} ; produkt = potenz {(*|/) potenz} ; potenz = vorzeichen [^ potenz]
//   vorzeichen = (-|+) vorzeichen | atom ; atom = zahl | name | name "(" summe {"," summe} ")" | "(" summe ")"
// Namen: pi, e und die Werte des Falls („werte“, der Reihe nach ausgewertet – spätere dürfen frühere nutzen).
// Funktionen: sqrt cbrt abs min max sin cos tan asin acos atan atan2 (Winkel in Grad), rad (Grad → Bogenmaß).
// „^“ bindet rechts und stärker als ein Vorzeichen davor: -2^2 = -4.

export class FormelFehler extends Error {
  constructor(text: string) {
    super(text);
    this.name = "FormelFehler";
  }
}

const GRAD = Math.PI / 180;
const FUNKTIONEN: Readonly<Record<string, { n: [number, number]; f: (a: number[]) => number }>> = Object.freeze({
  sqrt: { n: [1, 1], f: (a) => Math.sqrt(a[0]!) },
  cbrt: { n: [1, 1], f: (a) => Math.cbrt(a[0]!) },
  abs: { n: [1, 1], f: (a) => Math.abs(a[0]!) },
  min: { n: [1, 50], f: (a) => Math.min(...a) },
  max: { n: [1, 50], f: (a) => Math.max(...a) },
  sin: { n: [1, 1], f: (a) => Math.sin(a[0]! * GRAD) },
  cos: { n: [1, 1], f: (a) => Math.cos(a[0]! * GRAD) },
  tan: { n: [1, 1], f: (a) => Math.tan(a[0]! * GRAD) },
  asin: { n: [1, 1], f: (a) => Math.asin(a[0]!) / GRAD },
  acos: { n: [1, 1], f: (a) => Math.acos(a[0]!) / GRAD },
  atan: { n: [1, 1], f: (a) => Math.atan(a[0]!) / GRAD },
  atan2: { n: [2, 2], f: (a) => Math.atan2(a[0]!, a[1]!) / GRAD },
  rad: { n: [1, 1], f: (a) => a[0]! * GRAD },
});
const KONSTANTEN: Readonly<Record<string, number>> = Object.freeze({ pi: Math.PI, e: Math.E });

/** Einen Ausdruck mit den Namen aus `werte` ausrechnen; wirft FormelFehler (Syntax, unbekannter Name, nicht endlich). */
export function formel(text: string, werte: Readonly<Record<string, number>> = {}): number {
  let i = 0;
  const t = text.replaceAll("−", "-").replaceAll("×", "*").replaceAll("·", "*");
  const fehler = (was: string): never => {
    throw new FormelFehler(`„${text}“: ${was} bei Zeichen ${i + 1}`);
  };
  const leer = () => {
    while (i < t.length && /\s/.test(t[i]!)) i++;
  };
  const summe = (): number => {
    let a = produkt();
    for (leer(); t[i] === "+" || t[i] === "-"; leer()) a = t[i++] === "+" ? a + produkt() : a - produkt();
    return a;
  };
  const produkt = (): number => {
    let a = potenz();
    for (leer(); t[i] === "*" || t[i] === "/"; leer()) {
      const op = t[i++];
      const b = potenz();
      if (op === "/" && b === 0) fehler("Division durch 0");
      a = op === "*" ? a * b : a / b;
    }
    return a;
  };
  const potenz = (): number => {
    leer();
    if (t[i] === "-") return i++, -potenz();
    if (t[i] === "+") return i++, potenz();
    const a = atom();
    leer();
    if (t[i] === "^") return i++, a ** potenz();
    return a;
  };
  const atom = (): number => {
    leer();
    if (t[i] === "(") {
      i++;
      const a = summe();
      leer();
      if (t[i] !== ")") fehler("„)“ fehlt");
      i++;
      return a;
    }
    const zahl = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(t.slice(i));
    if (zahl) return (i += zahl[0].length), Number(zahl[0]);
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(t.slice(i));
    if (!name) return fehler(i < t.length ? `unerwartet „${t[i]}“` : "Ausdruck endet zu früh");
    i += name[0].length;
    leer();
    if (t[i] === "(") {
      const f = FUNKTIONEN[name[0]];
      if (!f) fehler(`unbekannte Funktion „${name[0]}“ (${Object.keys(FUNKTIONEN).join(", ")})`);
      i++;
      const args: number[] = [];
      leer();
      if (t[i] !== ")")
        for (;;) {
          args.push(summe());
          leer();
          if (t[i] === ",") {
            i++;
            continue;
          }
          if (t[i] !== ")") fehler("„)“ fehlt");
          break;
        }
      i++;
      if (args.length < f!.n[0] || args.length > f!.n[1]) fehler(`„${name[0]}“ nimmt ${f!.n[0]}–${f!.n[1]} Argumente, hier ${args.length}`);
      return f!.f(args);
    }
    if (Object.hasOwn(werte, name[0])) return werte[name[0]]!;
    if (Object.hasOwn(KONSTANTEN, name[0])) return KONSTANTEN[name[0]]!;
    return fehler(`unbekannter Name „${name[0]}“${Object.keys(werte).length ? ` (bekannt: ${Object.keys(werte).join(", ")})` : ""}`);
  };
  const r = summe();
  leer();
  if (i < t.length) fehler(`unerwartet „${t[i]}“`);
  if (!Number.isFinite(r)) throw new FormelFehler(`„${text}“ ergibt keine endliche Zahl`);
  return r;
}

/** Zahl oder Formel → Zahl */
export function wert(x: unknown, werte: Readonly<Record<string, number>>, wo: string): number {
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string") {
    try {
      return formel(x, werte);
    } catch (e) {
      throw new FormelFehler(`${wo}: ${(e as Error).message}`);
    }
  }
  throw new FormelFehler(`${wo}: Zahl oder Formel erwartet, nicht ${JSON.stringify(x)}`);
}

/** Die benannten Werte eines Falls der Reihe nach ausrechnen (spätere dürfen frühere nutzen). */
export function werteAuswerten(roh: Readonly<Record<string, unknown>> | undefined, wo = "werte"): Record<string, number> {
  const aus: Record<string, number> = {};
  for (const [name, x] of Object.entries(roh ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || Object.hasOwn(KONSTANTEN, name) || Object.hasOwn(FUNKTIONEN, name)) throw new FormelFehler(`${wo}: ungültiger Name „${name}“`);
    aus[name] = wert(x, aus, `${wo}.${name}`);
  }
  return aus;
}

/** Alle Formeln in einem JSON-Wert (tief) durch Zahlen ersetzen – Texte bleiben Texte, wenn `nurZahlen` sie nicht verlangt. */
export function tiefAuswerten(x: unknown, werte: Readonly<Record<string, number>>, wo: string, istZahl: (pfad: string) => boolean): unknown {
  if (Array.isArray(x)) return x.map((y, i) => tiefAuswerten(y, werte, `${wo}[${i}]`, istZahl));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, tiefAuswerten(v, werte, `${wo}.${k}`, istZahl)]));
  if (typeof x === "string" && istZahl(wo)) return wert(x, werte, wo);
  return x;
}
