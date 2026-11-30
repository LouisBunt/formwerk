// Sichtbare Texte im Quelltext finden (1.3, Englisch): für den Wächter scripts/sprache-test.ts und für das einmalige
// Umstellen auf tr(). Ein Text gilt als sichtbar, wenn er nach Sprache aussieht (Wörter mit Leerzeichen, Umlaute oder
// ein großgeschriebenes Wort) und nicht an einer Stelle steht, an der er Code ist: Import, Schlüssel, Vergleich,
// case, Id-Felder, CSS, Konsole, Map-/Speicher-Schlüssel, Suchbegriffe, Muster …
//   texteFinden(code, datei) → { schluessel: Texte in tr(…)/tr`…`, offen: sichtbare Texte ohne tr }

import { parseAst } from "rolldown/parseAst";

export interface Fund {
  text: string; // Schlüssel: Text bzw. Vorlage mit {0}, {1} …
  start: number;
  end: number;
  art: "literal" | "vorlage" | "jsxtext" | "jsxattribut";
  zeile: number;
}

type Knoten = { type: string; start: number; end: number; [k: string]: unknown };

export const TR_NAMEN: ReadonlySet<string> = new Set(["tr", "trs"]); // trs: tr unter anderem Namen, wo „tr“ belegt ist
// Weitere Aufrufe, deren erstes Argument ein Katalog-Schlüssel ist
const SCHLUESSEL_AUFRUFE: ReadonlySet<string> = new Set(["trMuster", "inAllenSprachen"]);

// Methoden, deren Text-Argumente Schlüssel, Muster oder Ereignisnamen sind
const SCHLUESSEL_METHODEN = new Set([
  "includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "split", "match", "matchAll", "search", "localeCompare",
  "get", "has", "delete", "getItem", "setItem", "removeItem", "querySelector", "querySelectorAll", "closest", "matches",
  "getElementById", "getElementsByClassName", "addEventListener", "removeEventListener", "getAttribute", "hasAttribute",
  "removeAttribute", "getPropertyValue", "setProperty", "removeProperty", "on", "once", "off", "emit", "invoke", "send",
  "handle", "removeAllListeners", "createElement", "createElementNS", "toggle", "contains", "add", "replaceAll", "replace",
  "postMessage", "dispatchEvent", "fetch", "importScripts", "require", "exposeInMainWorld", "padStart", "padEnd", "join",
  "error", "warn", "log", "info", "debug", "trace", "assert", "matchMedia", "protokoll", "time", "timeEnd", "mark", "measure", "befehl", "starten",
]);
// Methoden, bei denen nur das erste Argument Schlüssel ist (set(key, wert), replace(muster, ersatz), setAttribute(name, wert))
const NUR_ERSTES = new Set(["set", "setAttribute", "replace", "replaceAll", "setItem", "setProperty"]);
const SCHLUESSEL_FUNKTIONEN = new Set(["require", "befehl", "starten", "fetch", "Symbol", "RegExp", "URL", "Worker", "SharedWorker", "structuredClone", "importScripts", "trWenn", "vorlagenSchluessel", "trMuster", "inAllenSprachen", "deutsch", "fangName", "tasteName", "protokoll", "log", "matchMedia"]);
// Felder, deren Wert Code ist (Ids, Arten, Klassen, Tasten, Pfade …)
const CODE_FELDER = new Set([
  "id", "ids", "typ", "type", "art", "kategorie", "tag", "taste", "klasse", "class", "className", "css",
  "stil", "style", "testid", "pfad", "endung", "endungen", "mime", "schluessel", "key", "code", "kuerzel", "methode",
  "anordnung", "modus", "kind", "url", "href", "src", "befehlId", "variante", "rolle",
  "cursor", "ziel", "farbe", "ereignis", "kanal", "format", "rel", "target", "accept", "inputMode", "autoComplete", "suchbegriffe",
  "muster", "wenn", "nurAnordnung", "braucht", "aktion", "fehlerCode", "status",
]);
// JSX-Attribute, deren Wert Code ist
const CODE_ATTRIBUTE = new Set(["class", "className", "id", "key", "style", "type", "href", "src", "role", "for", "htmlFor", "name", "value", "d", "viewBox", "fill", "stroke", "transform", "points", "xmlns", "rel", "target", "method", "lang", "dir", "accept", "inputMode", "autoComplete", "pattern", "download", "tabIndex", "art", "variante", "ikon", "symbol", "taste", "kanal", "ort", "seite", "cursor"]);
// An Komponenten (großgeschrieben: <Zeile name="Einheit">) tragen auch name/value Text – Code sind dort nur diese
const KOMPONENTEN_CODE = new Set(["key", "class", "className", "id", "art", "variante", "ikon", "symbol", "taste", "kanal", "ort", "seite", "k", "typ", "type", "wert", "feld", "befehl", "panel", "gruppe", "testid", "cursor", "href", "src", "ziel"]);
const SICHTBARE_ARIA = new Set(["data-tip", "aria-label", "aria-description", "aria-roledescription", "aria-valuetext", "aria-placeholder"]);

function attributIstCode(attr: Knoten, element: Knoten | undefined): boolean {
  const a = name(attr.name) ?? "";
  if ((a.startsWith("data-") || a.startsWith("aria-")) && !SICHTBARE_ARIA.has(a)) return true;
  const el = element ? (name(element.name) ?? (element.name as Knoten | undefined)?.type ?? "") : "";
  const komponente = /^[A-Z]/.test(el) || el === "JSXMemberExpression";
  return komponente ? KOMPONENTEN_CODE.has(a) : CODE_ATTRIBUTE.has(a);
}

// Sieht der Text nach Sprache aus? (Wörter mit Leerzeichen, Umlaut/ß oder ein großgeschriebenes Wort; nicht CSS, Pfad, Muster)
export function sichtbar(s: string): boolean {
  const t = s.trim();
  if (!/[A-Za-zÄÖÜäöüß]{2}/.test(t)) return false;
  // Ein Wort allein zählt, wenn es großgeschrieben ist („Schale“, „UI-Skalierung“, „Sperren/Entsperren“, „Magnet\u00adtaschen“,
  // „⌕ Suche“, „Installieren …“)
  const wort = t.replace(/\u00ad/g, "").replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "");
  const einWort = /^([A-Z0-9]+-)?[A-ZÄÖÜ][a-zäöüß]+([-/]([A-ZÄÖÜa-zäöüß][a-zäöüß]+|[A-Z0-9]{2,}))*$/.test(wort);
  if (!(/[A-Za-zÄÖÜäöüß][^\n]*\s+[^\n]*[A-Za-zÄÖÜäöüß]/.test(t) || /[äöüÄÖÜß]/.test(t) || einWort)) return false;
  return !codeArtig(t);
}

// CSS, Pfade, Adressen, Markup, Zuweisungen, Zeilen von Dateiformaten
function codeArtig(t: string): boolean {
  if (/var\(--|rgba?\(|hsla?\(|calc\(|url\(|\d(px|rem|em|vh|vw|ms)\b|#[0-9a-fA-F]{3,8}\b|translate\(|rotate\(|scale\(|matrix\(|cubic-bezier|gradient\(|!important/.test(t)) return true;
  if (/^[Mm]\s*-?[\d.]/.test(t) && /^[MmLlHhVvCcSsQqTtAaZz0-9\s,.\-e]+$/.test(t)) return true; // SVG-Pfad (beginnt mit M und Zahl)
  if (/^(https?|file|data|blob|mailto):/.test(t) || /^[A-Za-z]:\\/.test(t)) return true; // Adresse, Windows-Pfad
  if (/^[.#[][\w-]/.test(t) && !/\s\p{Ll}{3,}\s/u.test(t)) return true; // CSS-Selektor
  if (/<\/?[a-zA-Z][\w:-]*(\s[^>]*)?>/.test(t)) return true; // Markup
  if (/^[a-z_$][\w.-]*(\s*[:=]\s*[\w.-]+)+$/.test(t)) return true; // a=b, a:b (klein beginnend – „Auswahl: Kante“ ist Text)
  if (/^<\?xml|^# Formwerk|^(format|comment|element|property|end_header|solid|endsolid|facet|outer loop|endloop|endfacet|vertex) /.test(t)) return true; // Dateiformate
  if (/^x(Min|Mid|Max)Y(Min|Mid|Max)\b|^Formwerk$/.test(t)) return true;
  if (/^\/[\w./ -]+$/.test(t) || /^--?[A-Za-z][\w-]*$/.test(t)) return true; // absoluter Pfad, Programm-Schalter
  if (/\b(void main|gl_Position|gl_FragColor|uniform (vec|float|mat|int|sampler)|varying |precision (high|medium|low)p)\b|^\(prefers-/.test(t)) return true; // GLSL, Media-Query
  if (/\$\(|\$\{?\w+\}?\b.*[|;&]|>&2|^\s*(set -[a-z]|if \[|rm -|cat --|exit |echo )|--noconfirm/.test(t)) return true; // Shell
  return false;
}

// Vorlagen sind oft kurz („Schnitt ${a} / ${b}“, „${x} von ${y}“): sichtbar, wenn ein Wort aus mindestens drei
// Buchstaben frei zwischen Leerzeichen oder Satzzeichen steht und der Rest nicht nach CSS, Pfad oder Kennung aussieht
export function vorlageSichtbar(teile: readonly string[]): boolean {
  const fest = teile.join(" ");
  const t = fest.trim();
  if (codeArtig(t)) return false;
  if (teile.every((x) => !/\s/.test(x)) && /^[\w.:|/#@-]*$/.test(teile.join(""))) return false; // Kennung „bajonett:${a}:${b}“, Klasse „chip${x}“
  if (/[{}<>;=]|\d(ms|s)\b/.test(t)) return false;
  return sichtbar(t) || /(^|[\s(‚„"'·–])([A-ZÄÖÜ][a-zäöüß]{2,}|[a-zäöüß]{3,})(?=[\s)‘“"'·:,.;!?…–]|$)/.test(fest);
}

const zeileVon = (code: string, pos: number) => code.slice(0, pos).split("\n").length;
const name = (n: unknown): string | null => {
  const k = n as Knoten | null;
  if (!k) return null;
  if (k.type === "Identifier" || k.type === "JSXIdentifier") return k.name as string;
  if (k.type === "Literal" && typeof k.value === "string") return k.value as string;
  if (k.type === "JSXNamespacedName") return `${name(k.namespace)}:${name(k.name)}`;
  return null;
};
const istTr = (n: unknown): boolean => {
  const k = n as Knoten;
  return !!k && k.type === "Identifier" && TR_NAMEN.has(k.name as string);
};

// JSX-Text so, wie er angezeigt wird: Zeilen getrimmt und mit einem Leerzeichen verbunden
const ENTITAETEN: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", shy: "\u00ad", ndash: "–", mdash: "—", hellip: "…", thinsp: "\u2009" };
const entschluesseln = (t: string) => t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (ganz, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITAETEN[e] ?? ganz));
export function jsxAnzeige(roh: string): string {
  return entschluesseln(roh).split(/\r?\n/).map((z, i, a) => (i === 0 ? z.trimEnd() : i === a.length - 1 ? z.trimStart() : z.trim())).filter((z, i, a) => z !== "" || (i !== 0 && i !== a.length - 1)).join(" ").trim();
}

// Steht der Text (Literal oder Vorlage) an einer Code-Stelle? eltern: von außen nach innen, letzter = direkter Elternknoten
function codeStelle(n: Knoten, eltern: Knoten[]): boolean {
  let kind: Knoten = n;
  for (let i = eltern.length - 1; i >= 0; i--) {
    const p = eltern[i];
    switch (p.type) {
      case "ImportDeclaration": case "ExportNamedDeclaration": case "ExportAllDeclaration": case "ImportExpression":
      case "TSLiteralType": case "TSEnumMember": case "TSImportType": case "TSExternalModuleReference": case "TSModuleDeclaration":
        return true;
      case "Property": case "PropertyDefinition": case "MethodDefinition": case "TSPropertySignature":
        if (p.key === kind) return true;
        if (p.type === "Property" && CODE_FELDER.has(name(p.key) ?? "")) return true;
        return false;
      case "BinaryExpression":
        if (["===", "!==", "==", "!=", "<", ">", "<=", ">=", "in", "instanceof"].includes(p.operator as string)) return true;
        break; // „+“: Teil eines größeren Texts – weiter nach oben schauen
      case "SwitchCase":
        return p.test === kind;
      case "ExpressionStatement":
        return typeof p.directive === "string"; // "use strict"
      case "CallExpression": case "NewExpression": {
        const callee = p.callee as Knoten;
        if (callee === kind) return false;
        const args = p.arguments as Knoten[];
        const idx = args.indexOf(kind);
        if (istTr(callee)) return true; // schon übersetzt
        if (callee.type === "Identifier" && SCHLUESSEL_FUNKTIONEN.has(callee.name as string)) return true;
        if (callee.type === "MemberExpression") {
          const m = name(callee.property);
          const obj = callee.object as Knoten;
          if (obj.type === "Identifier" && (obj.name === "console" || obj.name === "JSON" || obj.name === "Reflect" || obj.name === "Object")) return true;
          if (m && SCHLUESSEL_METHODEN.has(m) && (!NUR_ERSTES.has(m) || idx === 0)) return true;
        }
        return false;
      }
      case "TaggedTemplateExpression":
        return !istTr(p.tag);
      case "AssignmentExpression": {
        const l = p.left as Knoten;
        if (l.type === "MemberExpression" && ["className", "id", "cssText", "type", "href", "src", "key", "cursor", "name"].includes(name(l.property) ?? "")) return true;
        if (l.type === "MemberExpression" && (l.object as Knoten).type === "MemberExpression" && ["style", "dataset"].includes(name((l.object as Knoten).property) ?? "")) return true;
        return false;
      }
      case "JSXAttribute":
        return attributIstCode(p, eltern[i - 1]);
      case "ConditionalExpression": case "LogicalExpression": case "TSAsExpression": case "TSSatisfiesExpression": case "TSNonNullExpression":
      case "ParenthesizedExpression": case "ArrayExpression": case "SpreadElement": case "TemplateLiteral": case "ChainExpression": case "AwaitExpression":
      case "SequenceExpression": case "JSXExpressionContainer":
        break; // durchsichtig
      default:
        return false;
    }
    kind = p;
  }
  return false;
}

function* gehen(n: unknown, eltern: Knoten[]): Generator<[Knoten, Knoten[]]> {
  if (!n || typeof n !== "object") return;
  if (Array.isArray(n)) {
    for (const x of n) yield* gehen(x, eltern);
    return;
  }
  const k = n as Knoten;
  if (typeof k.type !== "string") return;
  yield [k, eltern];
  const e2 = [...eltern, k];
  for (const key of Object.keys(k)) {
    if (key === "type" || key === "start" || key === "end") continue;
    const v = k[key];
    if (v && typeof v === "object") yield* gehen(v, e2);
  }
}

export function sprachArt(datei: string): "ts" | "tsx" | "js" {
  return datei.endsWith(".tsx") ? "tsx" : datei.endsWith(".ts") ? "ts" : "js";
}

export function texteFinden(code: string, datei: string): { schluessel: Fund[]; offen: Fund[]; anCodeStelle: Fund[] } {
  const ast = parseAst(code, { lang: sprachArt(datei) }) as unknown as Knoten;
  const schluessel: Fund[] = [];
  const offen: Fund[] = [];
  const anCodeStelle: Fund[] = []; // tr an einer Stelle, an der der Wert Code ist (Klasse, Id, Vergleich, Rolle …)
  const fund = (text: string, k: Knoten, art: Fund["art"]): Fund => ({ text, start: k.start, end: k.end, art, zeile: zeileVon(code, k.start) });
  for (const [k, eltern] of gehen(ast, [])) {
    const p = eltern[eltern.length - 1];
    // Schon übersetzt: tr("…") und tr`…`
    if (k.type === "CallExpression" && (istTr(k.callee) || ((k.callee as Knoten).type === "Identifier" && SCHLUESSEL_AUFRUFE.has((k.callee as Knoten).name as string)))) {
      const a = (k.arguments as Knoten[])[0];
      if (a?.type === "Literal" && typeof a.value === "string") {
        schluessel.push(fund(a.value, a, "literal"));
        if (istTr(k.callee) && codeStelle(k, eltern)) anCodeStelle.push(fund(a.value, a, "literal"));
      }
      continue;
    }
    if (k.type === "TaggedTemplateExpression" && istTr(k.tag)) {
      const q = (k.quasi as Knoten).quasis as Knoten[];
      const f = fund(q.map((x) => (x.value as { cooked: string }).cooked).reduce((s, t, i) => (i ? `${s}{${i - 1}}${t}` : t), ""), k, "vorlage");
      schluessel.push(f);
      if (codeStelle(k, eltern)) anCodeStelle.push(f);
      continue;
    }
    if (k.type === "Literal" && typeof k.value === "string") {
      if (p?.type === "JSXAttribute") {
        if (attributIstCode(p, eltern[eltern.length - 2])) continue;
        if (sichtbar(k.value)) offen.push(fund(k.value, k, "jsxattribut"));
        continue;
      }
      if (p && istTr(p.callee)) continue;
      if (sichtbar(k.value as string) && !codeStelle(k, eltern)) offen.push(fund(k.value as string, k, "literal"));
      continue;
    }
    if (k.type === "TemplateLiteral") {
      if (p?.type === "TaggedTemplateExpression") continue;
      const teile = (k.quasis as Knoten[]).map((x) => (x.value as { cooked: string }).cooked ?? "");
      if (vorlageSichtbar(teile) && !codeStelle(k, eltern)) offen.push(fund(teile.reduce((s, t, i) => (i ? `${s}{${i - 1}}${t}` : t), ""), k, "vorlage"));
      continue;
    }
    if (k.type === "JSXText") {
      const t = jsxAnzeige(k.value as string);
      // auch Überschriften in Versalien („VERLAUF“) – im JSX-Text sind das keine Dateiformat-Wörter
      if (sichtbar(t) || /^[A-ZÄÖÜ][A-ZÄÖÜ ]{3,}$/.test(t)) offen.push(fund(t, k, "jsxtext"));
    }
  }
  // Zeilen mit „// sprache: fest“ bleiben deutsch: interne Namen, die zufällig wie Text aussehen (Tastennamen der
  // Belegung, Fangarten, Dateiformate) – angezeigt werden sie über eine Übersetzung an der Anzeigestelle
  const zeilen = code.split("\n");
  const fest = (f: Fund) => !zeilen[f.zeile - 1]?.includes("sprache: fest");
  return { schluessel, offen: offen.filter(fest), anCodeStelle: anCodeStelle.filter(fest) };
}
