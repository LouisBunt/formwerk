// Globale Parameter & Formeln (Voll-CAD Etappe 2a): reine Formel- und Abhängigkeits-Engine ohne DOM und ohne Kern.
//
// - Formel-Grammatik: +, −, *, /, Klammern, Vorzeichen, typografische Zeichen (− × ÷), deutsches Dezimalkomma
//   (außerhalb von Funktionen; in Funktionen trennt „;“ oder „,“ genau wie zahlLesen), Einheiten (mm, cm, m, in, zoll,
//   °, grad, %), Konstante pi, Funktionen (min, max, abs, round, sqrt) und Projekt-Variablen (Original-Schreibweise).
// - Zyklusprüfung & topologische Auswertung: Vorwärtsbezüge funktionieren, Kreise liefern eine klare Meldung
//   („Kreisbezug: a → b → a“), unabhängige gültige Variablen bleiben trotzdem aufgelöst.
// - Sicheres Umbenennen: ersetzt nur ganze Bezeichner-Tokens (nie Teilstrings, nie Funktionsnamen).

import { aehnlichster, AUSDRUCK_MAX, FUNKTIONEN, WERT_MAX } from "../rezepte/ausdruck.ts";
import { tr } from "../sprache/sprache.ts";
import type { Szene } from "../szene/szene.ts";

export const VARIABLE_NAME_RE = /^[A-Za-zÄÖÜäöüß_][\wÄÖÜäöüß]*$/;
export const RESERVIERTE_NAMEN: ReadonlySet<string> = new Set(["pi", "min", "max", "abs", "round", "sqrt", "mm", "cm", "m", "grad", "in", "zoll"]);

export interface VariableDaten {
  readonly name: string;
  readonly ausdruck: string;
}

export type FormelErgebnis = { ok: true; wert: number; namen: string[] } | { ok: false; fehler: string };

export interface VariablenStand {
  readonly werte: Readonly<Record<string, number>>;
  readonly fehler: Readonly<Record<string, string>>;
  readonly reihenfolge: readonly string[];
  readonly abhaengig: Readonly<Record<string, readonly string[]>>;
}

export interface VerwendungInfo {
  readonly gesamt: number;
  readonly variablen: readonly string[];
  readonly objekte: readonly string[];
}

const EINHEIT_FAKTOR: Readonly<Record<string, number>> = Object.freeze({
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  zoll: 25.4,
  "°": 1,
  grad: 1,
  "%": 0.01,
});

const TIEFE_MAX = 40;
const BEZEICHNER_RE = /^[A-Za-zÄÖÜäöüß_][\wÄÖÜäöüß]*/;

const normalisieren = (roh: string) => roh.trim().replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");

function semikolonInKlammer(t: string, von: number): boolean {
  let tiefe = 0;
  for (let j = von; j < t.length; j++) {
    const c = t[j];
    if (c === "(") tiefe++;
    else if (c === ")") {
      if (tiefe === 0) return false;
      tiefe--;
    } else if (c === ";" && tiefe === 0) return true;
  }
  return false;
}

// Rekursiver Abstieg: wertet entweder aus (mit `werte`) oder sammelt nur Namen (`nurNamen: true`).
function auswertenIntern(roh: string, werte: Readonly<Record<string, number>>, nurNamen: boolean): FormelErgebnis {
  const t = normalisieren(roh);
  if (!t) return { ok: false, fehler: tr("Ausdruck ist leer") };
  if (t.length > AUSDRUCK_MAX) return { ok: false, fehler: tr`Ausdruck über ${AUSDRUCK_MAX} Zeichen` };
  let i = 0;
  let tiefe = 0;
  const namen = new Set<string>();

  const leer = () => {
    while (i < t.length && /\s/.test(t[i]!)) i++;
  };

  // Optionale nachgestellte Einheit hinter einer Zahl oder „)“ (z. B. „2 cm“, „45°“, „150%“, „(a+b) mm“).
  // Ein Bezeichner, der in `werte` als Variable existiert, wird hier nie als Einheit verschluckt.
  const einheitLesen = (): number => {
    const start = i;
    leer();
    if (t[i] === "°" || t[i] === "%") {
      const e = t[i++]!;
      return EINHEIT_FAKTOR[e]!;
    }
    const m = BEZEICHNER_RE.exec(t.slice(i));
    if (m) {
      const k = m[0].toLowerCase();
      if (Object.hasOwn(EINHEIT_FAKTOR, k) && !Object.hasOwn(werte, m[0])) {
        i += m[0].length;
        return EINHEIT_FAKTOR[k]!;
      }
    }
    i = start;
    return 1;
  };

  const atom = (dez: boolean): number => {
    leer();
    if (++tiefe > TIEFE_MAX) throw new Error(tr("Ausdruck zu tief verschachtelt"));
    try {
      const c = t[i];
      if (c === "(") {
        i++;
        const v = summe(dez);
        leer();
        if (t[i] !== ")") throw new Error(tr("„)“ fehlt"));
        i++;
        return v * einheitLesen();
      }
      if (c === "-") {
        i++;
        return -atom(dez);
      }
      if (c === "+") {
        i++;
        return atom(dez);
      }
      const mZahl = (dez ? /^(?:\d+[.,]\d*|\d+|[.,]\d+)/ : /^(?:\d+\.\d*|\d+|\.\d+)/).exec(t.slice(i));
      if (mZahl) {
        const v = Number.parseFloat(mZahl[0].replace(",", "."));
        if (!Number.isFinite(v) || Math.abs(v) > WERT_MAX) throw new Error(tr`Zahl zu groß (höchstens ${WERT_MAX})`);
        i += mZahl[0].length;
        return v * einheitLesen();
      }
      const mName = BEZEICHNER_RE.exec(t.slice(i));
      if (mName) {
        const name = mName[0];
        const klein = name.toLowerCase();
        i += name.length;
        leer();
        if (t[i] === "(") {
          if (!Object.hasOwn(FUNKTIONEN, klein)) {
            const v = aehnlichster(klein, Object.keys(FUNKTIONEN));
            throw new Error(tr`Unbekannte Funktion „${name}“${v ? tr` – meintest du „${v}“?` : ""}`);
          }
          const fn = FUNKTIONEN[klein]!;
          i++;
          const trenner = semikolonInKlammer(t, i) ? ";" : ",";
          const args: number[] = [];
          leer();
          if (t[i] !== ")") {
            for (;;) {
              args.push(summe(trenner === ";"));
              leer();
              if (t[i] !== trenner) break;
              i++;
            }
          }
          if (t[i] !== ")") throw new Error(tr("„)“ fehlt"));
          i++;
          if (args.length < fn.min || args.length > fn.max) throw new Error(tr`„${name}“ erwartet ${fn.min === fn.max ? fn.min : tr`${fn.min} bis ${fn.max}`} Argumente`);
          if (nurNamen) return 1 * einheitLesen();
          if (klein === "round" && args.length === 2 && !(Number.isInteger(args[1]) && Math.abs(args[1]!) <= 15)) throw new Error(tr("„round“: Stellen müssen ganzzahlig zwischen −15 und 15 liegen"));
          const res = fn.f(args);
          if (klein === "sqrt" && Number.isNaN(res)) throw new Error(tr("Wurzel aus einer negativen Zahl"));
          return res * einheitLesen();
        }
        if (klein === "pi") return Math.PI * einheitLesen();
        if (Object.hasOwn(FUNKTIONEN, klein)) throw new Error(tr`„${name}“ ist eine Funktion – ${name}(…)`);
        if (Object.hasOwn(EINHEIT_FAKTOR, klein) && !Object.hasOwn(werte, name)) throw new Error(tr`Einheit „${name}“ ohne Zahl`);
        namen.add(name);
        if (nurNamen) return 1 * einheitLesen();
        if (Object.hasOwn(werte, name)) return werte[name]! * einheitLesen();
        const v = aehnlichster(name, Object.keys(werte));
        throw new Error(tr`Unbekannter Parameter „${name}“${v ? tr` – meintest du „${v}“?` : ""}`);
      }
      throw new Error(c === undefined ? tr("Ausdruck endet zu früh") : tr`Unerwartetes Zeichen „${c}“`);
    } finally {
      tiefe--;
    }
  };

  const produkt = (dez: boolean): number => {
    let v = atom(dez);
    for (leer(); t[i] === "*" || t[i] === "/"; leer()) {
      const op = t[i++]!;
      const b = atom(dez);
      if (op === "*") v *= b;
      else {
        if (!nurNamen && b === 0) throw new Error(tr("Division durch 0"));
        v = nurNamen ? 1 : v / b;
      }
    }
    return v;
  };

  const summe = (dez: boolean): number => {
    let v = produkt(dez);
    for (leer(); t[i] === "+" || t[i] === "-"; leer()) {
      const op = t[i++]!;
      const b = produkt(dez);
      v = op === "+" ? v + b : v - b;
    }
    return v;
  };

  try {
    const wert = summe(true);
    leer();
    if (i < t.length) return { ok: false, fehler: tr`Unerwartetes Zeichen „${t[i]}“` };
    if (!nurNamen && (!Number.isFinite(wert) || Math.abs(wert) > WERT_MAX)) return { ok: false, fehler: tr("Ergebnis ist keine gültige Zahl") };
    return { ok: true, wert, namen: [...namen] };
  } catch (e) {
    return { ok: false, fehler: e instanceof Error ? e.message : String(e) };
  }
}

export function formelAuswerten(ausdruck: string, werte: Readonly<Record<string, number>> = {}): FormelErgebnis {
  return auswertenIntern(ausdruck, werte, false);
}

export function formelNamen(ausdruck: string): string[] {
  const r = auswertenIntern(ausdruck, {}, true);
  return r.ok ? r.namen : [];
}

// Gibt den bereinigten Formeltext zurück, wenn mindestens ein Parameter darin vorkommt; reine Zahlen lösen eine Bindung ab.
export function formelTextFuerBindung(text: string): string | undefined {
  const t = text.trim();
  if (!t) return undefined;
  return formelNamen(t).length > 0 ? t : undefined;
}

export function variableNamePruefen(name: string, vorhanden: readonly string[], altName?: string): string | null {
  const n = name.trim();
  if (!n) return tr("Name fehlt");
  if (!VARIABLE_NAME_RE.test(n)) return tr("Name muss mit einem Buchstaben oder _ beginnen (nur Buchstaben, Ziffern und _)");
  if (RESERVIERTE_NAMEN.has(n.toLowerCase())) return tr`„${n}“ ist ein reservierter Name`;
  if (vorhanden.some((x) => x === n && x !== altName)) return tr`Parameter „${n}“ gibt es schon`;
  return null;
}

// Topologische Auswertung aller Projekt-Variablen mit Zykluserkennung (Vorwärtsbezüge erlaubt)
export function variablenAufloesen(variablen: readonly VariableDaten[]): VariablenStand {
  const nachName = new Map<string, VariableDaten>();
  const fehler: Record<string, string> = Object.create(null);
  const abhaengig: Record<string, string[]> = Object.create(null);
  for (const v of variablen) {
    if (nachName.has(v.name)) {
      fehler[v.name] = tr`Parameter „${v.name}“ ist doppelt`;
      continue;
    }
    nachName.set(v.name, v);
    const probe = auswertenIntern(v.ausdruck, {}, true);
    abhaengig[v.name] = probe.ok ? probe.namen : [];
    if (!probe.ok) fehler[v.name] = probe.fehler;
  }

  const werte: Record<string, number> = Object.create(null);
  const reihenfolge: string[] = [];
  const zustand = new Map<string, 1 | 2>(); // 1 = aktiv auf Stapel, 2 = fertig
  const pfad: string[] = [];

  const besuche = (name: string): void => {
    const z = zustand.get(name);
    if (z === 2) return;
    if (z === 1) {
      const ab = pfad.indexOf(name);
      const kreis = [...pfad.slice(ab), name].join(" → ");
      for (const k of pfad.slice(ab)) if (!Object.hasOwn(fehler, k)) fehler[k] = tr`Kreisbezug: ${kreis}`;
      return;
    }
    zustand.set(name, 1);
    pfad.push(name);
    for (const dep of abhaengig[name] ?? []) {
      if (nachName.has(dep)) besuche(dep);
    }
    pfad.pop();
    zustand.set(name, 2);

    if (Object.hasOwn(fehler, name)) return;
    const v = nachName.get(name)!;
    const fehlendeDep = (abhaengig[name] ?? []).find((d) => nachName.has(d) && Object.hasOwn(fehler, d));
    if (fehlendeDep) {
      const text = tr`Hängt an fehlerhaftem Parameter „${fehlendeDep}“`;
      fehler[name] = text;
      return;
    }
    const erg = formelAuswerten(v.ausdruck, werte);
    if (!erg.ok) fehler[name] = erg.fehler;
    else {
      werte[name] = erg.wert;
      reihenfolge.push(name);
    }
  };

  for (const v of variablen) if (nachName.get(v.name) === v) besuche(v.name);
  return { werte, fehler, reihenfolge, abhaengig };
}

// Ersetzt ganze Bezeichner-Tokens exakt === altName (nie Teilstrings, nie Funktionsnamen vor „(“)
export function formelUmbenennen(ausdruck: string, altName: string, neuName: string): string {
  let out = "";
  let i = 0;
  while (i < ausdruck.length) {
    const m = BEZEICHNER_RE.exec(ausdruck.slice(i));
    if (m) {
      const wort = m[0];
      const danach = ausdruck.slice(i + wort.length).trimStart();
      if (wort === altName && !danach.startsWith("(")) out += neuName;
      else out += wort;
      i += wort.length;
    } else {
      out += ausdruck[i++];
    }
  }
  return out;
}

// Zählt direkte Verwendungen jeder Variable in anderen Variablen, Erzeugern und Skizzenmaßen
export function verwendungenZaehlen(szene: Szene): Map<string, VerwendungInfo> {
  const vars = new Map<string, Set<string>>();
  const objs = new Map<string, Set<string>>();
  const merkenVar = (ziel: string, quelle: string) => {
    let s = vars.get(ziel);
    if (!s) vars.set(ziel, (s = new Set()));
    s.add(quelle);
  };
  const merkenObj = (ziel: string, objName: string) => {
    let s = objs.get(ziel);
    if (!s) objs.set(ziel, (s = new Set()));
    s.add(objName);
  };
  for (const v of szene.variablen) {
    for (const n of formelNamen(v.ausdruck)) if (n !== v.name) merkenVar(n, v.name);
  }
  for (const o of szene.objekte.values()) {
    if ("erzeuger" in o && o.erzeuger?.formeln) {
      for (const f of Object.values(o.erzeuger.formeln)) for (const n of formelNamen(f)) merkenObj(n, o.name);
    }
    if (o.art === "skizze") {
      for (const m of o.modell.masse) {
        if (m.formel) for (const n of formelNamen(m.formel)) merkenObj(n, o.name);
      }
    }
    if (o.art === "mass" && o.formel) {
      for (const n of formelNamen(o.formel)) merkenObj(n, o.name);
    }
  }
  const aus = new Map<string, VerwendungInfo>();
  for (const v of szene.variablen) {
    const vl = [...(vars.get(v.name) ?? [])];
    const ol = [...(objs.get(v.name) ?? [])];
    aus.set(v.name, { gesamt: vl.length + ol.length, variablen: vl, objekte: ol });
  }
  return aus;
}
