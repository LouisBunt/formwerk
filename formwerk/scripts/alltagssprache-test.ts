// Wächter „Alltagssprache“ (Richtung „Die Bedienung soll kinderleicht sein“): Auf dem Anfängerweg – Startfenster,
// Erststart, Einführung, Einsteiger-Hilfe – und in der Anordnung „Geführt“ steht kein CAD-Fachwort. Was ein Fachwort ist
// und was stattdessen steht, sagt src/befehle/woerter.ts.
//
// Geltungsbereich (Entscheidung des Inhabers): Fachwörter werden nur auf dem Anfängerweg und in „Geführt“ ersetzt –
// Werkstatt, Werkbank und Klassisch behalten ihren Wortlaut, auch Befehlsnamen, Suchbegriffe und Tastenkürzel. Was nur
// die Werkstatt zeigt, liest dieser Test darum nicht. Was beide zeigen, richtet sich nach der Anordnung
// (befehle/fassung.ts): der Werkstatt-Text steht in einer Konstante WERKSTATT_TEXTE, die dieser Test auslässt, der Text
// für „Geführt“ an seinem Ort – `inGefuehrt() ? "STL-Teil wählen" : WERKSTATT_TEXTE.waehlen`. Damit das Auslassen nichts
// verdeckt, prüft der Test jeden Bezug auf WERKSTATT_TEXTE: er steht im Nein-Zweig von `inGefuehrt() ? … : …` oder ist
// die Katalog-Beschreibung, deren Fassung für „Geführt“ in befehle/alltag.ts steht und hier als Daten gelesen wird. Ein
// Verweis auf die Werkstatt in Klammern – „(Werkstatt: „Erzeuger“)“ – nennt für Werkstatt-Nutzer den Namen, der dort auf
// dem Bildschirm steht; er zählt nicht, sofern der Name wirklich ein Reiter oder Panel der Werkstatt ist.
//
// Die Texte kommen aus den Quellen selbst, nie aus einer Abschrift:
//   Daten      das Modul laden und seine Texte lesen (Einführung, Hilfe-Einträge, Alltagsnamen, Katalog, Anordnung,
//              Maushilfe, Plugin-Beschreibungen)
//   Quelltext  die .ts/.tsx-Datei zerlegen und alles Sichtbare herausziehen – Zeichenketten, Vorlagen-Texte, JSX-Text,
//              zusammengesetzt, so weit es fest steht (`Rechen${"kern"}`, "Rechen" + "kern", JSX `Rechen{"kern"}`);
//              ohne Kommentare, Importe, Typen, Vergleiche, Klassen- und Test-Attribute, Suchbegriffe und Befehls-Ids
//
// ANFAENGERWEG nennt jede Quelle mit ihrem Grund. BEKANNT ist fast leer und bleibt es: ein Fachwort auf dem
// Anfängerweg wird umformuliert. Geblieben ist allein der Leitsatz unter der Wortmarke – ihn ändert der Inhaber.
// Nicht gelesen werden: die Befehle der Zell-Plugins (plugins/*/plugin.js – nur ihre Beschreibung im Erststart), die
// übrigen Befehle (Kollisionen, Armierung, Zerleger-Dialog, Text …), das Öffnen und Importieren von Dateien (gelesen
// werden allein die Meldungen beim Einfügen eines STL-Teils und von Kurven: import/einfuegen.ts), die Einstellungen,
// das Fenster „Über Formwerk“ und die Fehlertexte des Rechenkerns. Vom Zerleger liest der Test nur die Meldungen der
// Planung (zerleger/plan.ts): er ist über die große Suche und die Hilfe „Zu groß fürs Bett“ erreichbar, steht aber nicht
// unter „Was möchtest du tun?“.
// Das Umwandeln eines STL-Teils (src/umwandeln/) wird gelesen, weil „Geführt“ es bei gewähltem STL-Teil anbietet; nicht
// gelesen werden umwandeln/skript.ts (Beschreibung für Terminal und KI, dort bleiben die Fachwörter) und umwandeln/rechnen.ts,
// geometrie.ts, kegel.ts, torus.ts (Rechnung ohne Text für Menschen). Interne Fehlerarten („nicht-manifold“) sind keine Anzeige. Die Befehle hinter den Maß-Etiketten (werkzeuge/masse.ts,
// koerpermass.ts) werden gelesen: ihre Meldungen und Gründe zeigen die Etiketten mit. Ebenfalls gelesen: Ausschnitt,
// Ebenen und Verschieben/Drehen/Skalieren (ausschnitt.ts, boxschnitt.ts, ebenen.ts, transform.ts) – „Geführt“ bietet sie an.
// Nicht gelesen: werkzeuge/rundrechteck.ts (die Prüfung der Ebene, die Text, Stempel und Eurorack selbst übergeben – ein
// Anfänger gibt sie nie ein) und werkzeuge/werkzeugnetz.ts (Werkzeugnetze der Armierung und des Zerlegers, beide nicht auf dem Anfängerweg).
//   node scripts/alltagssprache-test.ts     · --liste: alle Funde, auch die bekannten · --texte: alle gelesenen Texte
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";
import { ALLTAG, ALLTAG_BESCHREIBUNG } from "../src/befehle/alltag.ts";
import type { Befehl, KontextLage } from "../src/befehle/register.ts";
import { FACHWOERTER, fachwoerterIn, type Fund, WERKSTATTWOERTER } from "../src/befehle/woerter.ts";

// Die Einstellungen lesen localStorage schon beim Laden – ein Speicher statt der Node-Warnung; die Module danach laden
const speicher = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => speicher.get(k) ?? null, setItem: (k: string, v: string) => void speicher.set(k, v) } });

const { PRESET_NAMEN, WUERFEL_SEITEN } = await import("../src/app/ansicht/navigation.ts");
const { ABSCHNITTE, hilfeEintraege } = await import("../src/app/hilfe/inhalt.ts");
const { TOUR } = await import("../src/app/hilfe/tour.ts");
const { ANORDNUNGEN, REITER } = await import("../src/app/ui/leisten.ts");
const { PANELS } = await import("../src/app/ui/panels.ts");
const { katalogAnmelden } = await import("../src/befehle/katalog.ts");
const { kontextWerkzeuge } = await import("../src/befehle/kontext.ts");
const { alleBefehle, befehl, beschreibungIn } = await import("../src/befehle/register.ts");
const { mitgelieferteAnmelden } = await import("../src/plugins/mitgeliefert.ts");
const { ANLEITUNGEN } = await import("../src/befehle/anleitungen.ts");
const { netzBefehleAnmelden } = await import("../src/netz/befehle.ts");

// Ordner über dem Skript als Dateipfad – dekodiert (`.pathname` ließe „%20“ für ein Leerzeichen stehen)
const wurzelVon = (modul: string) => fileURLToPath(new URL("..", modul));
const WURZEL = wurzelVon(import.meta.url); // formwerk/

interface Text {
  ort: string; // wo in der Quelle: Eintrag, Schritt, Befehl – bei Quelltext Teil und Zeile
  text: string;
}
interface Quelle {
  id: string; // Datei ab formwerk/ bzw. ein kurzer Name für Daten
  grund: string; // warum ein Anfänger diese Texte liest
  streng?: true; // nur für Anfänger geschrieben: hier gibt es keine BEKANNT-Ausnahme
  texte: () => Text[];
}

// ── Quelltext: Sichtbares aus .ts/.tsx ──────────────────────────────────────────────────────────────────────────────
// Nicht sichtbar und darum ausgelassen: Attribute für Stil und Tests, Suchbegriffe (dort sind englische und Fachwörter
// gewollt), Vergleichswerte, Typen und das erste Argument von Aufrufen, die einen Kern-Auftrag („tessellieren“), einen
// CSS-Wähler oder ein Ereignis nehmen. Lieber ein Text zu viel als einer zu wenig: alles andere zählt als sichtbar.
const TECHNISCHES_ATTRIBUT = /^(class|className|key|id|type|role|style|ref|for|autocomplete|inputMode|tabIndex|src|href|target|rel|d|points|transform|viewBox|width|height|fill|stroke|x\d?|y\d?|cx|cy|r|rx|ry|data-(?!tip).*|aria-(?!label$|description$|valuetext$).*)$/;
const TECHNISCHES_FELD: ReadonlySet<string> = new Set(["suchbegriffe"]);
const TECHNISCHER_AUFRUF: ReadonlySet<string> = new Set(["anfrage", "querySelector", "querySelectorAll", "closest", "matches", "NetzFehler", "addEventListener", "removeEventListener", "getAttribute"]);
const TYP_HUELLEN: ReadonlySet<string> = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "TSInstantiationExpression"]);
const OHNE_SCHLUESSEL: ReadonlySet<string> = new Set(["type", "start", "end", "typeAnnotation", "typeArguments", "typeParameters", "returnType", "superTypeArguments", "decorators"]);
// Kein Text für Menschen: ohne zwei Buchstaben in Folge, eine Id mit Punkten („koerper.hochziehen“) oder ein CSS-Wähler
// („.karte“, „[data-x]“, „:hover“ – ein Leerzeichen gleich danach heißt Text: „: Körper folgt …“ hinter einem Einschub)
const technisch = (t: string) => !/\p{L}{2}/u.test(t) || /^[\w-]+(?:\.[\w-]+)+$/.test(t) || /^[.#[:]\S/.test(t);

type Knoten = { type: string; start: number } & Record<string, unknown>;
const istKnoten = (x: unknown): x is Knoten => typeof x === "object" && x !== null && typeof (x as { type?: unknown }).type === "string";
const nameVon = (x: unknown): string | undefined => (istKnoten(x) ? (typeof x.name === "string" ? x.name : typeof x.value === "string" ? x.value : undefined) : undefined);

// Ein Text-Ausdruck als Folge fester Stücke und der Einschübe dazwischen, deren Wert erst beim Zeigen feststeht (Knoten).
// Zeichenketten, Vorlagen und „+“-Ketten setzen sich zusammen, so weit sie fest stehen: `Rechen${"kern"}` und
// "Rechen" + "kern" ergeben „Rechenkern“ – Stück für Stück gelesen fiele das Wort durch. null: kein Text-Ausdruck.
// Nicht aufgelöst werden bedingte Einschübe (`a ? "x" : "y"`, jede Seite wird für sich gelesen) und Namen von Konstanten.
type Stueck = string | Knoten;
function stueckeVon(x: unknown): Stueck[] | null {
  if (!istKnoten(x)) return null;
  if (x.type === "ParenthesizedExpression" || TYP_HUELLEN.has(x.type)) return stueckeVon(x.expression);
  if (x.type === "Literal") return typeof x.value === "string" ? [x.value] : null;
  if (x.type === "TemplateLiteral") {
    const fest = (x.quasis as { value: { cooked?: string | null; raw: string } }[]).map((q) => q.value.cooked ?? q.value.raw);
    return (x.expressions as Knoten[]).reduce<Stueck[]>((aus, e, i) => [...aus, ...(stueckeVon(e) ?? [e]), fest[i + 1]], [fest[0]]);
  }
  if (x.type === "BinaryExpression" && x.operator === "+") {
    const l = stueckeVon(x.left), r = stueckeVon(x.right);
    return l || r ? [...(l ?? [x.left as Knoten]), ...(r ?? [x.right as Knoten])] : null;
  }
  return null;
}

// JSX-Text, wie er gezeigt wird: Einrückung und Zeilenwechsel fallen weg, Zeilen mit Text verbindet ein Leerzeichen
function jsxText(roh: string): string {
  const zeilen = roh.split(/\r\n|\n|\r/);
  const letzte = Math.max(0, zeilen.findLastIndex((z) => /[^ \t]/.test(z)));
  return zeilen
    .map((z, i) => {
      let t = z.replace(/\t/g, " ");
      if (i > 0) t = t.replace(/^ +/, "");
      if (i < zeilen.length - 1) t = t.replace(/ +$/, "");
      return t && i !== letzte ? `${t} ` : t;
    })
    .join("");
}

interface Literal {
  text: string;
  teil: string; // Name der Deklaration auf oberster Ebene (Funktion, Konstante), sonst „(oben)“
  zeile: number;
}

// `datei` bestimmt nur die Sprache (.ts oder .tsx) und steht in Fehlermeldungen
function literale(datei: string, quelle = readFileSync(join(WURZEL, datei), "utf8")): { alle: Literal[]; teile: Set<string> } {
  const r = parseSync(datei, quelle);
  assert.equal(r.errors.length, 0, `${datei} lässt sich nicht zerlegen: ${r.errors[0]?.message}`);
  const zeilen: number[] = [0];
  for (let i = 0; i < quelle.length; i++) if (quelle[i] === "\n") zeilen.push(i + 1);
  const zeileVon = (pos: number) => {
    let a = 0, b = zeilen.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (zeilen[m] <= pos) a = m;
      else b = m - 1;
    }
    return a + 1;
  };
  const alle: Literal[] = [];
  const nimm = (roh: string, n: Knoten, teil: string) => {
    const text = roh.replace(/\s+/g, " ").trim();
    if (text && !technisch(text)) alle.push({ text, teil, zeile: zeileVon(n.start) });
  };
  const istText = (x: unknown) => stueckeVon(x) !== null;
  // Ein zusammengesetzter Text: die Stücke als ein Text, jeder Einschub darin als „…“ – die Einschübe für sich gelesen
  const zusammen = (stuecke: readonly Stueck[], n: Knoten, teil: string) => {
    nimm(stuecke.map((s) => (typeof s === "string" ? s : "…")).join(""), n, teil);
    for (const s of stuecke) if (typeof s !== "string") besuch(s, teil);
  };
  // Kinder eines JSX-Elements: Text und Text-Ausdrücke nebeneinander ergeben zusammen, was sichtbar wird
  // (`Rechen{"kern"}` → „Rechenkern“); ein Element oder ein anderer Ausdruck beendet das Stück und wird für sich gelesen
  const kinder = (liste: readonly Knoten[], teil: string) => {
    let stuecke: Stueck[] = [];
    let anfang: Knoten | undefined; // das erste Kind mit Inhalt – seine Zeile gilt für das Stück
    const abschliessen = () => {
      if (anfang) zusammen(stuecke, anfang, teil);
      stuecke = [];
      anfang = undefined;
    };
    for (const k of liste) {
      const ausdruck = k.type === "JSXExpressionContainer" && istKnoten(k.expression) ? k.expression : undefined;
      const s = k.type === "JSXText" ? [jsxText(String(k.value))] : ausdruck?.type === "JSXEmptyExpression" ? [] : stueckeVon(ausdruck); // {/* Kommentar */} zeigt nichts
      if (!s) {
        abschliessen();
        besuch(k, teil);
        continue;
      }
      if (!anfang && s.some((x) => typeof x !== "string" || /\S/.test(x))) anfang = k;
      stuecke.push(...s);
    }
    abschliessen();
  };
  const besuch = (x: unknown, teil: string): void => {
    if (Array.isArray(x)) return x.forEach((y) => besuch(y, teil));
    if (!istKnoten(x)) return;
    const n = x;
    switch (n.type) {
      case "ImportDeclaration":
      case "ExportAllDeclaration":
      case "ImportExpression":
        return;
      case "ExportNamedDeclaration":
      case "ExportDefaultDeclaration":
        return besuch(n.declaration, teil);
      case "Literal":
        if (typeof n.value === "string") nimm(n.value, n, teil);
        return;
      case "TemplateLiteral":
        return zusammen(stueckeVon(n)!, n, teil); // Vorlagen-Text: feste Einschübe gehören dazu, jeder andere wird „…“
      case "JSXText":
        return nimm(jsxText(String(n.value)), n, teil);
      case "JSXElement":
      case "JSXFragment":
        for (const [k, v] of Object.entries(n)) if (k !== "children" && !OHNE_SCHLUESSEL.has(k)) besuch(v, teil);
        return kinder(n.children as Knoten[], teil);
      case "JSXAttribute": {
        const a = n.name as Knoten;
        const name = a.type === "JSXNamespacedName" ? `${nameVon(a.namespace)}:${nameVon(a.name)}` : (nameVon(a) ?? "");
        return TECHNISCHES_ATTRIBUT.test(name) ? undefined : besuch(n.value, teil);
      }
      case "Property":
        if (n.computed) besuch(n.key, teil);
        else if (TECHNISCHES_FELD.has(nameVon(n.key) ?? "")) return;
        return besuch(n.value, teil);
      case "BinaryExpression":
        if (["===", "!==", "==", "!="].includes(String(n.operator))) {
          if (!istText(n.left)) besuch(n.left, teil);
          if (!istText(n.right)) besuch(n.right, teil);
          return;
        }
        if (n.operator === "+") {
          const stuecke = stueckeVon(n); // "Rechen" + "kern" ist ein Text
          if (stuecke) return zusammen(stuecke, n, teil);
        }
        break;
      case "SwitchCase":
        if (!istText(n.test)) besuch(n.test, teil);
        return besuch(n.consequent, teil);
      case "CallExpression":
      case "NewExpression": {
        const c = n.callee as Knoten;
        const name = c.type === "MemberExpression" && !c.computed ? nameVon(c.property) : nameVon(c);
        const argumente = n.arguments as unknown[];
        besuch(c, teil);
        return besuch(name && TECHNISCHER_AUFRUF.has(name) && istText(argumente[0]) ? argumente.slice(1) : argumente, teil);
      }
    }
    if (TYP_HUELLEN.has(n.type)) return besuch(n.expression, teil);
    if (n.type.startsWith("TS")) return; // Typen
    for (const [k, v] of Object.entries(n)) if (!OHNE_SCHLUESSEL.has(k)) besuch(v, teil);
  };
  const teile = new Set<string>();
  for (const s of (r.program as unknown as { body: Knoten[] }).body) {
    const d = (s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && istKnoten(s.declaration) ? s.declaration : s;
    if (d.type === "ImportDeclaration" || d.type === "ExportAllDeclaration" || d.type === "ExportNamedDeclaration" || d.type.startsWith("TS")) continue; // Importe, Weiterreichen, Typen
    const benannt: [string, unknown][] =
      d.type === "FunctionDeclaration" || d.type === "ClassDeclaration" ? [[nameVon(d.id) ?? "(oben)", d]] : d.type === "VariableDeclaration" ? (d.declarations as Knoten[]).map((v): [string, unknown] => [nameVon(v.id) ?? "(oben)", v]) : [["(oben)", d]];
    for (const [name, knoten] of benannt) {
      teile.add(name);
      besuch(knoten, name);
    }
  }
  return { alle, teile };
}

// Eine Quelltext-Datei als Quelle; `nur`: allein diese Teile (Funktionen, Konstanten der obersten Ebene) – `ohne`: alle
// außer diesen. Ein genanntes Teil, das es nicht mehr gibt, lässt den Test scheitern (umbenannt? Liste nachziehen).
function quelltext(datei: string, grund: string, wahl: { nur?: readonly string[]; ohne?: readonly string[]; streng?: true } = {}): Quelle {
  return {
    id: datei,
    grund,
    ...(wahl.streng && { streng: true as const }),
    texte: () => {
      const { alle, teile } = literale(datei);
      for (const t of [...(wahl.nur ?? []), ...(wahl.ohne ?? [])]) assert.ok(teile.has(t), `${datei}: das Teil „${t}“ gibt es nicht mehr – ANFAENGERWEG nachziehen`);
      return alle.filter((l) => (wahl.nur ? wahl.nur.includes(l.teil) : !wahl.ohne?.includes(l.teil))).map((l) => ({ ort: `${l.teil}, Zeile ${l.zeile}`, text: l.text }));
    },
  };
}

// ── Werkstatt-Texte: nur im Nein-Zweig ──────────────────────────────────────────────────────────────────────────────
// Jeder Bezug auf WERKSTATT_TEXTE steht im Nein-Zweig von `inGefuehrt() ? … : …` (befehle/fassung.ts) – oder er ist die
// `beschreibung` eines Katalog-Eintrags (`beschreibung: WERKSTATT_TEXTE.x`), deren Fassung für „Geführt“ in
// befehle/alltag.ts steht. Sonst stünde ein Text, den dieser Test auslässt, womöglich auch in „Geführt“.
interface Bezug {
  zeile: number;
  erlaubt: boolean;
}
function werkstattBezuege(datei: string, quelle = readFileSync(join(WURZEL, datei), "utf8")): Bezug[] {
  const r = parseSync(datei, quelle);
  assert.equal(r.errors.length, 0, `${datei} lässt sich nicht zerlegen: ${r.errors[0]?.message}`);
  const zeileVon = (pos: number) => quelle.slice(0, pos).split("\n").length;
  const istFrage = (x: unknown) => istKnoten(x) && x.type === "CallExpression" && nameVon(x.callee) === "inGefuehrt" && (x.arguments as unknown[]).length === 0;
  const istBezug = (x: unknown) => istKnoten(x) && x.type === "Identifier" && x.name === "WERKSTATT_TEXTE";
  const aus: Bezug[] = [];
  const besuch = (x: unknown, imNein: boolean): void => {
    if (Array.isArray(x)) return x.forEach((y) => besuch(y, imNein));
    if (!istKnoten(x)) return;
    if (x.type === "VariableDeclarator" && nameVon(x.id) === "WERKSTATT_TEXTE") return; // die Konstante selbst
    if (istBezug(x)) return void aus.push({ zeile: zeileVon(x.start), erlaubt: imNein });
    if (x.type === "ConditionalExpression" && istFrage(x.test)) {
      besuch(x.consequent, false); // Ja-Zweig: „Geführt“
      return besuch(x.alternate, true);
    }
    const wert = x.value as Knoten | undefined;
    if (x.type === "Property" && !x.computed && nameVon(x.key) === "beschreibung" && istKnoten(wert) && wert.type === "MemberExpression" && istBezug(wert.object))
      return void aus.push({ zeile: zeileVon(wert.start), erlaubt: true }); // Katalog-Beschreibung der Werkstatt
    for (const [k, v] of Object.entries(x)) if (!OHNE_SCHLUESSEL.has(k)) besuch(v, imNein);
  };
  besuch(r.program, false);
  return aus;
}
// Alle Quellen unter src/, die WERKSTATT_TEXTE nennen
function mitWerkstattTexten(ordner = join(WURZEL, "src"), rel = "src"): string[] {
  return readdirSync(ordner, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return mitWerkstattTexten(join(ordner, e.name), `${rel}/${e.name}`);
    return /\.tsx?$/.test(e.name) && readFileSync(join(ordner, e.name), "utf8").includes("WERKSTATT_TEXTE") ? [`${rel}/${e.name}`] : [];
  });
}

// ── Daten ────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Tasten-Platzhalter {befehl.id} werden beim Zeigen zur Taste oder zum Befehlsnamen – für die Prüfung ein neutrales Zeichen
const ohnePlatzhalter = (t: string) => t.replace(/\{[a-zA-Z0-9]+\.[a-zA-Z0-9.]+\}/g, "⌨");

// Die Abschnitte der Hilfe, die ein Einsteiger liest: „Erste Schritte“ (der Einstieg selbst, darin „Das erste Teil“) und
// „Drucken“ (das Ende des Wegs: Exportieren). „Werkzeuge“ und „Tastenkürzel“ zeigen Katalog- und Tastennamen,
// „Fernsteuerung/MCP“ richtet sich an Terminal-Nutzer.
const EINSTEIGER_ABSCHNITTE: readonly string[] = ["erste-schritte", "drucken"];

// Auswahl-Lagen auf dem Weg Rechteck/Quader → Loch → Rundung: was dabei gewählt ist und welche Werkzeuge „Geführt“ dann
// unter „Was möchtest du tun?“ anbietet (befehle/kontext.ts); `geschlossen`: eine gezeichnete Fläche ist da (das Rechteck)
const WEG_LAGEN: readonly { lage: KontextLage; wann: string; erzeuger?: true; geschlossen?: true }[] = [
  { lage: "leer", wann: "nichts gewählt" },
  { lage: "kurve", wann: "gezeichnetes Rechteck gewählt", geschlossen: true },
  { lage: "eben", wann: "Fläche gewählt" },
  { lage: "koerper", wann: "Teil gewählt", erzeuger: true },
  { lage: "kante", wann: "Kante gewählt" },
  { lage: "netz", wann: "importiertes STL-Teil gewählt" },
];

katalogAnmelden();
mitgelieferteAnmelden(); // Gehäuse, Inlay, Magnettaschen, Scharnier, Bajonett bringen ihre Einträge selbst mit
netzBefehleAnmelden(); // STL-Teile verbinden, reparieren, schneiden, in einen Körper umwandeln
// Wie im Befehle-Test: alle Werkzeuge gebaut gedacht (die Ausführungen melden erst die Werkzeug-Module an)
const katalog = alleBefehle().map((b): Befehl => ({ ...b, ausfuehren: b.ausfuehren ?? (async () => {}) }));

function pluginTexte(): Text[] {
  const ordner = join(WURZEL, "plugins");
  return readdirSync(ordner)
    .filter((n) => existsSync(join(ordner, n, "plugin.json")))
    .flatMap((n) => {
      const m = JSON.parse(readFileSync(join(ordner, n, "plugin.json"), "utf8")) as { name?: string; beschreibung?: string };
      return [{ ort: `${n} · Name`, text: m.name ?? "" }, { ort: `${n} · Beschreibung`, text: m.beschreibung ?? "" }].filter((t) => t.text);
    });
}

// ── Der Anfängerweg: was geprüft wird, und warum ───────────────────────────────────────────────────────────────────
const ANFAENGERWEG: readonly Quelle[] = [
  // Erststart und Einstieg
  {
    id: "tour",
    grund: "Einführung beim ersten Start (src/app/hilfe/tour.ts): sechs Karten – das Erste, was ein Anfänger liest",
    streng: true,
    texte: () => TOUR.flatMap((s) => [{ ort: `Schritt „${s.id}“ · Titel`, text: s.titel }, { ort: `Schritt „${s.id}“ · Text`, text: ohnePlatzhalter(s.text) }]),
  },
  quelltext("src/app/ui/Einfuehrung.tsx", "Karte der Einführung (Weiter, Zurück, Überspringen) und der Hinweis in der leeren Szene", { streng: true }),
  quelltext("src/app/ui/Erstwahl.tsx", "Erststart: Fenster „Mitgelieferte Plugins“", { streng: true }),
  quelltext("src/app/ui/Willkommen.tsx", "Erster Start: Willkommensschritt „Ich bin neu“ / „Ich kenne CAD“", { streng: true }),
  quelltext("src/app/ui/Uebung.tsx", "Übung „Dein erstes Teil“: Karte, Zähler, Knöpfe, Abschluss", { streng: true }),
  { id: "plugins", grund: "Erststart: die Häkchenliste zeigt Name und Beschreibung jedes mitgelieferten Plugins (plugins/*/plugin.json)", texte: pluginTexte },
  quelltext("src/app/ui/Startfenster.tsx", "Startfenster: Neu und Vorlagen, Öffnen, Zuletzt geöffnet, Wiederherstellen – dazu die Nachfragen beim Speichern"),
  quelltext("src/app/start.tsx", "Start der App: Meldungen, wenn Formwerk langsamer rechnen muss oder sich nach einem Absturz neu gestartet hat"),
  {
    id: "hilfe",
    grund: "Hilfe für Einsteiger (src/app/hilfe/inhalt.ts): die Abschnitte „Erste Schritte“ (darin „Das erste Teil“) und „Drucken“ (Exportieren am Ende des Wegs), dazu die Namen aller Abschnitte",
    streng: true,
    texte: () => [
      ...ABSCHNITTE.map((a) => ({ ort: `Abschnitt ${a.id}`, text: a.name })),
      ...hilfeEintraege({ befehle: [], belegung: [], finden: () => undefined, anzeige: (t) => t, maus: "" })
        .filter((e) => EINSTEIGER_ABSCHNITTE.includes(e.abschnitt))
        .flatMap((e) => [{ ort: `${e.id} · Titel`, text: e.titel }, { ort: `${e.id} · Text`, text: ohnePlatzhalter(e.text) }]),
    ],
  },
  {
    id: "anleitungen",
    grund: "Anleitungen der Werkzeuge (src/befehle/anleitungen.ts): „So geht's“ in der Hilfe, die Schritte der Übung „Dein erstes Teil“ und später die Video-Skripte",
    streng: true,
    texte: () =>
      ANLEITUNGEN.flatMap((a) => [
        { ort: `${a.befehl} · wozu`, text: a.wozu },
        ...(a.vorher ? [{ ort: `${a.befehl} · vorher`, text: a.vorher }] : []),
        ...a.schritte.map((s, i) => ({ ort: `${a.befehl} · Schritt ${i + 1}`, text: ohnePlatzhalter(s.text) })),
        { ort: `${a.befehl} · Beispiel`, text: a.beispiel.text },
      ]),
  },
  quelltext("src/app/ui/Hilfe.tsx", "Hilfe-Fenster: Suche, Abschnitte, Knöpfe der Einträge", { streng: true }),
  // Die Anordnung „Geführt“ und woraus sie ihre Zeilen, Knöpfe und Hinweise bezieht
  quelltext("src/app/ui/Gefuehrt.tsx", "Anordnung „Geführt“: Kopf mit großer Suche, Nächster Schritt, Was möchtest du tun?, Fertige Teile, Dein Teil, Hinweise, Status, Pins", { streng: true }),
  { id: "alltag", grund: "Alltagsnamen der Werkzeuge (src/befehle/alltag.ts): die fetten Zeilen unter „Was möchtest du tun?“", streng: true, texte: () => Object.entries(ALLTAG).map(([id, text]) => ({ ort: id, text })) },
  {
    id: "alltag-beschreibungen",
    grund: "Beschreibungen für „Geführt“ (src/befehle/alltag.ts), wo die des Katalogs ein Fachwort trägt: Tooltip, Hilfe und „Nächster Schritt“ in „Geführt“",
    streng: true,
    texte: () => Object.entries(ALLTAG_BESCHREIBUNG).map(([id, text]) => ({ ort: id, text })),
  },
  {
    id: "gefuehrt-werkzeuge",
    grund: "Katalog: die Werkzeuge, die „Geführt“ auf dem Weg anbietet – ihre Beschreibung in der Fassung für „Geführt“ (befehle/alltag.ts, sonst die des Katalogs) steht im Tooltip der Zeile (der Name bleibt: er steht klein unter dem Alltagsnamen, der ihn erklärt)",
    texte: () => {
      const gesehen = new Map<string, Text>();
      for (const l of WEG_LAGEN)
        for (const b of kontextWerkzeuge({ lage: l.lage, erzeuger: l.erzeuger === true, geschlossen: l.geschlossen === true }, katalog))
          if (!gesehen.has(b.id)) gesehen.set(b.id, { ort: `${b.id} (${l.wann}) · Beschreibung`, text: beschreibungIn(b, "gefuehrt") });
      return [...gesehen.values()];
    },
  },
  {
    id: "fertige-teile",
    grund: "Katalog: Grundkörper und Vorlagen – die Chips unter „Fertige Teile“ tragen den Namen (ohne Alltagsnamen daneben), ihr Tooltip die Beschreibung",
    texte: () => katalog.filter((b) => b.typ === "baustein").flatMap((b) => [{ ort: `${b.id} · Name`, text: b.name }, { ort: `${b.id} · Beschreibung`, text: b.beschreibung }]),
  },
  quelltext("src/app/hinweise.ts", "Hinweise, „Nächster Schritt“ und Pins in „Geführt“: Titel, Sätze und Knöpfe jeder Art von Hinweis"),
  quelltext("src/app/naechster.ts", "„Nächster Schritt“ in „Geführt“: Vorschläge ohne Fehler – Titel, Sätze und Knöpfe", { streng: true }),
  {
    id: "anordnung",
    grund: "Name und Beschreibung der Anordnung „Geführt“ (Einstellungen → Aussehen) und die Titel ihrer Panels",
    texte: () => [{ ort: "Name", text: ANORDNUNGEN.gefuehrt.name }, { ort: "Beschreibung", text: ANORDNUNGEN.gefuehrt.text }, ...PANELS.gefuehrt.map((p) => ({ ort: `Panel ${p.id}`, text: p.name }))],
  },
  { id: "maus", grund: "Maushilfe in der Statusleiste von „Geführt“ und im Hinweis der leeren Szene (src/app/ansicht/navigation.ts)", texte: () => Object.entries(PRESET_NAMEN).map(([id, p]) => ({ ort: id, text: p.text })) },
  { id: "wuerfel", grund: "Würfel in „Geführt“: Seiten zum Anklicken und ihre Hinweise (src/app/ansicht/navigation.ts, src/app/ui/Navigation.tsx)", streng: true, texte: () => Object.entries(WUERFEL_SEITEN).flatMap(([id, s]) => [{ ort: id, text: s.text }, { ort: `${id} Hinweis`, text: s.tipp }]) },
  quelltext("src/app/ui/werkzeugzeile.tsx", "Zeile eines Werkzeugs in „Geführt“: Alltagsname, Name, Tooltip"),
  quelltext("src/app/ui/Befehlssuche.tsx", "Befehlssuche – das große Suchfeld von „Geführt“ und die Einführung führen hierher", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/app/ui/App2.tsx", "Über der Ansicht in „Geführt“: Chips „Ganze Teile · Flächen · Kanten“ und „Schräg · Vorne · Oben“, Knopf „Exportieren“, Meldungen, Anzeige beim Start", { ohne: ["Statusleiste", "WERKSTATT_TEXTE"] }), // Statusleiste: nur Werkstatt und Klassisch
  quelltext("src/app/berechnung.ts", "Band über der Ansicht (ui/BerechnungsBand.tsx zeigt nur diese Texte) und Meldungen zur Berechnung: fällt aus, startet neu, rechnet lange, verlorene Teile, Auswege, „Berechnung neu starten“ in der Befehlssuche", { streng: true }),
  quelltext("src/app/ui/Fehlergrenze.tsx", "Ersatzansicht nach einem Fehler der Oberfläche: Notsicherung, Neu laden, Beenden", { streng: true }),
  quelltext("src/app/ui/Masse.tsx", "Maße am gewählten Teil in der Ansicht (Ansicht → Maße, von Anfang an eingeschaltet): Breite, Tiefe, Höhe anklicken – das Feld sagt, was ein neues Maß mit dem Teil macht"),
  quelltext("src/app/ui/KoerperMasse.tsx", "Maße am Körper in der Ansicht, angelegt mit „Maß ansehen und ändern“ (in „Geführt“ bei gewählter Fläche angeboten): Zahl anklicken – das Feld sagt, was der Körper tut"),
  quelltext("src/app/ui/Menue.tsx", "☰ Menü in „Geführt“ – über Datei → Speichern führt der Weg", { ohne: ["UeberFenster"] }),
  quelltext("src/app/ui/Panels.tsx", "Rahmen der Panels in „Geführt“: Titel, Zahlen im Kopf, Panel-Menü"),
  quelltext("src/app/ui/Seiten.tsx", "Teileliste „Deine Teile“, die Art-Namen unter „Dein Teil“ und die Knöpfe eines STL-Teils (Reparieren, Schneiden)", { nur: ["ART_NAME", "objektWaehlen", "sichtbarUmschalten", "SchlossSymbol", "Schloss", "Szenenbaum", "NetzEigenschaften"] }),
  quelltext("src/app/ui/symbole.ts", "Symbole der Teileliste und ihre Tooltips"),
  quelltext("src/app/ui/RezeptRegal.tsx", "„Meine Rezepte“ in der linken Spalte von „Geführt“"),
  quelltext("src/app/ui/MessenPanel.tsx", "Panel „Messen“ in der rechten Spalte von „Geführt“ – erscheint mit dem ersten Messwert"),
  quelltext("src/app/ui/FernStatus.tsx", "Statusleiste von „Geführt“: Anzeige, wenn ein Terminal oder eine KI mitarbeitet"),
  // Die Befehle des Wegs Rechteck/Quader → Loch → Rundung → Speichern/Exportieren: Hinweise, Felder, Optionen, Meldungen
  quelltext("src/app/ui/Kopf.tsx", "Befehlskarte: der Rahmen um jeden laufenden Befehl (Hinweis, Felder, Anwenden, Abbrechen) und die Fensterknöpfe", { nur: ["Befehlsleiste", "Felder", "InfoZeile", "Fensterknoepfe"] }),
  quelltext("src/app/ui/ReglerPanel.tsx", "Regler-Panel des laufenden Befehls (rechte Spalte in „Geführt“) und die Bedienelemente der Felder"),
  quelltext("src/befehle/rahmen.ts", "Befehlsrahmen: Meldungen, die jeder Befehl des Wegs auslösen kann (keine Zahl, Feld leer …)"),
  quelltext("src/werkzeuge/grundwerkzeuge.ts", "Rechteck, Quader, Hochziehen, Rundung – und ihre Nachbarn in derselben Liste (Kreis, Linienzug, Verschieben, Löschen): Hinweise, Felder, Optionen, Fehlermeldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/erzeuger/grundkoerper.ts", "Quader, Zylinder, Kugel als fertige Teile: Felder und Hinweis beim Ändern der Maße (der Doppelklick aus der Einführung)"),
  quelltext("src/app/ui/Skizze.tsx", "Nach dem ersten Rechteck: Chip und Statuszeile der Skizze", { nur: ["SkizzenChip", "SkizzenStatus"] }),
  quelltext("src/skizze/modell.ts", "… und der Zustand der Skizze, den beide zeigen", { nur: ["statusTextAlltag"] }),
  quelltext("src/werkzeuge/bohrung.ts", "Loch für eine Schraube: Hinweise, Gruppen, Optionen, Meldungen"),
  quelltext("src/werkzeuge/bohrung-ort.ts", "Loch: Meldungen zum angeklickten Ort"),
  quelltext("src/werkzeuge/bohrung-tiefe.ts", "Loch: Meldung zur Tiefe"),
  quelltext("src/werkzeuge/bohrgeometrie.ts", "Loch: Meldungen zum Aufbau (Senkung, Mutter, Einsatz)", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/daten/normteile.ts", "Loch: Namen der Typen und die Maß-Zeilen der Info"),
  quelltext("src/befehle/zugaben.ts", "Loch: Felder der Abschnitte „Passung“ und „Zugaben“"),
  quelltext("src/werkzeuge/loch.ts", "Rundes Loch: Hinweise, Feld, Knopf und Meldungen"),
  quelltext("src/werkzeuge/datei.ts", "Speichern und Öffnen: Meldungen"),
  quelltext("src/werkzeuge/export.ts", "Exportieren: Meldungen und Warnungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/export/befehl.ts", "Exportieren: Hinweis, Gruppen und Optionen der Befehlskarte", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/export/formate.ts", "Exportieren: Formate, Einheiten und Feinheiten mit ihren Tooltips", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/export/hinweise.ts", "Exportieren: Hinweise zu Einlagen und Pausen"),
  quelltext("src/app/ui/Kontextmenue.tsx", "Rechtsklick auf ein Teil: passende Werkzeuge oben, darunter Sperren, Ausblenden, Kopie, Löschen"),
  quelltext("src/erzeuger/inlay/befehl.ts", "Inlay (bei gezeichnetem Rechteck angeboten): Hinweise und Ablehnungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/verbinden.ts", "Verbinden, Abziehen, Gemeinsames behalten: Hinweise, „Tauschen“ und Meldungen"),
  quelltext("src/werkzeuge/pushpull.ts", "Wand ziehen (bei gewählter Fläche angeboten): Hinweise, Felder, Optionen und Meldungen", { ohne: ["WERKSTATT_TEXTE"] }), // Werkstatt-Wörter: nur Werkstatt, Werkbank, Klassisch
  quelltext("src/werkzeuge/anordnen.ts", "Spiegeln, Vervielfältigen, Aushöhlen: Hinweise, Felder, Optionen und Meldungen (bei gewähltem Teil angeboten)", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/masse.ts", "Maße ändern: Breite, Tiefe, Höhe anklicken – Hinweise, Felder und Meldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/koerpermass.ts", "Maß ansehen und ändern (bei gewählter Fläche oder Kante angeboten): Hinweise, Felder, Optionen und Meldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/sperre.ts", "Sperren und Entsperren (Rechtsklick auf ein Teil, Schloss in der Teileliste): Meldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/huellkoerper.ts", "Hüllkörper zeigen (☰ Menü → Ansicht, große Suche): Hinweis, Optionen und Meldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/export/skizze-export.ts", "Exportieren als SVG oder DXF: Meldungen zur Auswahl und zur Zeichnung", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/ausschnitt.ts", "Stelle als eigenes Teil herauslösen (bei gewähltem Teil angeboten): Hinweise, Felder und Meldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/boxschnitt.ts", "Hilfsrechnung des Ausschnitts: Fehler, wenn der Schnitt kein gültiges Teil ergibt", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/ebenen.ts", "Ebene versetzt, in der Mitte, im Winkel (ohne Auswahl und bei Kante angeboten): Hinweise und Meldungen", { ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/werkzeuge/transform.ts", "Verschieben, Drehen, Skalieren (bei gewähltem Teil angeboten): Hinweise, Felder und Meldungen"),
  // Ein importiertes STL-Teil: seine Befehle und alles, was dabei gemeldet wird (Fragen, Fehler, Berichte, Schritte im Verlauf)
  quelltext("src/netz/befehle.ts", "STL-Teil verbinden, reparieren, schneiden: Hinweise, Wahl und Fehler bei falscher Auswahl (die Namen der Befehle bleiben wie in der Werkstatt; ihre Beschreibung liest „gefuehrt-werkzeuge“)", { streng: true, ohne: ["NETZ_BEFEHLE", "WERKSTATT_TEXTE"] }),
  quelltext("src/netz/objekte.ts", "STL-Teil: Meldungen nach dem Import, Reparaturbericht, Namen der Schritte im Verlauf und Fehler bei falscher Auswahl", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/netz/netz.ts", "STL-Teil: Fehler beim Einlesen und die Mängel, die eine Meldung nennt (offene Kanten …)", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/netz/manifold.ts", "STL-Teil verbinden und schneiden: Fehler der Berechnung", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/netz/dienst.ts", "STL-Teil: Fehler, wenn die Berechnung im Hintergrund ausfällt", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  // STL-Teil in einen Körper umwandeln (bei gewähltem STL-Teil angeboten, Alltagsname „STL in einen echten Körper verwandeln“): Befehl, Berechnung und alles, was dabei gemeldet wird
  quelltext("src/umwandeln/befehl.ts", "STL-Teil in einen Körper umwandeln: Hinweise, Felder, Info und Meldungen", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/umwandeln/analyse.ts", "STL-Teil umwandeln: Fortschritt und Fehler beim Prüfen des STL-Teils (die Berechnung läuft im Hintergrund, ihre Meldungen erscheinen in der Befehlskarte)", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/umwandeln/brep.ts", "STL-Teil umwandeln: Fehler beim Bau des Körpers (die Zeile des Dateiformats BREP_OHNE_DREIECKE ist kein Text für Menschen)", { streng: true, ohne: ["BREP_OHNE_DREIECKE", "WERKSTATT_TEXTE"] }),
  quelltext("src/umwandeln/ablauf.ts", "STL-Teil umwandeln: Fortschritt und Fehler beim Prüfen des fertigen Körpers", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/zerleger/plan.ts", "STL-Zerleger (über die große Suche und die Hilfe „Zu groß fürs Bett“ zu erreichen): Meldungen der Planung bei einem leeren oder nicht geschlossenen STL-Teil und bei Schnitten außerhalb", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/import/einfuegen.ts", "Datei importieren (☰ Menü → Datei, Startfenster, Datei auf das Fenster ziehen): Meldungen und Fortschritt beim Einfügen von STL-Teilen und Kurven", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
  quelltext("src/netz/logik.ts", "STL-Teil: Fehler bei einer unbekannten Anfrage an die Berechnung", { streng: true, ohne: ["WERKSTATT_TEXTE"] }),
];

// ── Bekannt: die eine Stelle, die ein Fachwort trägt und beim Inhaber liegt ───────────────────────────────────────
// `stelle` ist ein Stück des Texts, das die Stelle eindeutig macht; sie deckt genau `anzahl` Vorkommen ihres Worts in
// ihrer Quelle (ohne Angabe eines), und jedes Vorkommen passt zu genau einer Stelle. Ein Vorkommen mehr – ein neuer Text
// mit demselben Stück, ein zweites Mal das Wort im selben Satz – lässt den Test scheitern, eines weniger ebenso; trifft
// eine Zeile gar nicht mehr zu, ist sie zu streichen. Die Liste wächst nicht: neue Fachwörter werden umformuliert.
interface Bekannt {
  quelle: string;
  stelle: string;
  wort: string;
  grund: string;
  anzahl?: number; // so viele Vorkommen des Worts gehören zur Stelle – ohne Angabe genau eines
}
const BEKANNT: readonly Bekannt[] = [
  { quelle: "src/app/ui/Startfenster.tsx", wort: "Direktmodellieren", stelle: "Direktmodellieren für den 3D-Druck", grund: "Untertitel unter der Wortmarke – der Leitsatz des Programms; ihn ändert allein der Inhaber" },
];
// Vorkommen, die BEKANNT deckt (Summe der `anzahl`) – als Zahl, damit ein Zuwachs zwei Stellen braucht und auffällt,
// auch wenn er sich als größere `anzahl` an eine vorhandene Zeile hängt
const BEKANNT_STAND = 1;
const gedeckt = (liste: readonly Bekannt[]) => liste.reduce((a, b) => a + (b.anzahl ?? 1), 0);

// ── Verweis auf die Werkstatt ─────────────────────────────────────────────────────────────────────────────────────
// „(Werkstatt: „Erzeuger“)“ hinter dem Namen, den „Geführt“ zeigt, nennt Werkstatt-Nutzern den Namen auf ihrem
// Bildschirm – wörtlich, auch mit Fachwort. Gilt nur für echte Namen der Werkstatt (Reiter und Panels); jedes andere Wort
// in dieser Klammer bleibt ein Fund.
const WERKSTATT_NAMEN: ReadonlySet<string> = new Set([...REITER.map((x) => x.name), ...PANELS.werkstatt.map((x) => x.name)]);
const ohneWerkstattVerweis = (t: string) => t.replace(/ ?\(Werkstatt: „([^“”„]+)“\)/g, (ganz, name: string) => (WERKSTATT_NAMEN.has(name) ? "" : ganz));

// ── Sammeln und prüfen ───────────────────────────────────────────────────────────────────────────────────────────────
interface Vorkommen extends Fund {
  quelle: string;
  ort: string;
  text: string;
}
const passt = (b: Bekannt, s: Vorkommen) => b.quelle === s.quelle && b.wort === s.wort && s.text.includes(b.stelle);
interface Zahl {
  stelle: Bekannt;
  vorkommen: Vorkommen[];
}
interface Befund {
  funde: Vorkommen[];
  neu: Vorkommen[];
  mehrdeutig: { vorkommen: Vorkommen; stellen: Bekannt[] }[];
  zuViele: Zahl[];
  zuWenige: Zahl[];
  erledigt: Bekannt[];
}
// Rein: alle Fachwörter der Texte und wie sie zu den bekannten Stellen stehen. Jedes Vorkommen gehört zu genau einer
// Stelle – `neu`: zu keiner, `mehrdeutig`: zu mehreren (es zählt dann bei jeder, gemeldet wird die Mehrdeutigkeit). Jede
// Stelle deckt genau `anzahl` Vorkommen – `zuViele`, `zuWenige`, und ganz ohne Vorkommen ist sie `erledigt`.
function pruefen(texte: ReadonlyMap<string, readonly Text[]>, bekannt: readonly Bekannt[]): Befund {
  const funde = [...texte].flatMap(([quelle, ts]) => ts.flatMap((t) => fachwoerterIn(ohneWerkstattVerweis(t.text)).map((f): Vorkommen => ({ ...f, quelle, ort: t.ort, text: t.text }))));
  const je = new Map<Bekannt, Vorkommen[]>(bekannt.map((b) => [b, []]));
  const neu: Vorkommen[] = [];
  const mehrdeutig: Befund["mehrdeutig"] = [];
  for (const s of funde) {
    const stellen = bekannt.filter((b) => passt(b, s));
    if (stellen.length === 0) neu.push(s);
    if (stellen.length > 1) mehrdeutig.push({ vorkommen: s, stellen });
    for (const b of stellen) je.get(b)!.push(s);
  }
  const zahlen = [...je].map(([stelle, vorkommen]): Zahl => ({ stelle, vorkommen }));
  return {
    funde,
    neu,
    mehrdeutig,
    zuViele: zahlen.filter((z) => z.vorkommen.length > (z.stelle.anzahl ?? 1)),
    zuWenige: zahlen.filter((z) => z.vorkommen.length > 0 && z.vorkommen.length < (z.stelle.anzahl ?? 1)),
    erledigt: zahlen.filter((z) => z.vorkommen.length === 0).map((z) => z.stelle),
  };
}
const kurz = (t: string) => (t.length > 150 ? `${t.slice(0, 150)}…` : t);
const zeile = (s: Vorkommen) => `${s.quelle} (${s.ort}): „${s.treffer}“ → ${s.statt}\n      in: „${kurz(s.text)}“`;
const stelleText = (b: Bekannt) => `${b.quelle} · ${b.wort} · „${b.stelle}“`;
const zuVieleText = (z: Zahl) => `${stelleText(z.stelle)} deckt ${z.vorkommen.length} Vorkommen statt ${z.stelle.anzahl ?? 1} – das hinzugekommene umformulieren (die Liste wächst nicht):\n    ${z.vorkommen.map(zeile).join("\n    ")}`;
const zuWenigeText = (z: Zahl) => `${stelleText(z.stelle)} deckt nur noch ${z.vorkommen.length} von ${z.stelle.anzahl ?? 1} Vorkommen – „anzahl“ senken und BEKANNT_STAND nachziehen`;
const mehrdeutigText = (m: Befund["mehrdeutig"][number]) => `${zeile(m.vorkommen)}\n      passt zu ${m.stellen.length} bekannten Stellen: ${m.stellen.map((b) => `„${b.stelle}“`).join(", ")} – die Stellen genauer fassen`;

const texte = new Map<string, Text[]>(ANFAENGERWEG.map((q) => [q.id, q.texte()]));
const befund = pruefen(texte, BEKANNT);

if (process.argv.includes("--texte")) {
  for (const q of ANFAENGERWEG) console.log(`\n${q.id} – ${q.grund}\n  ${texte.get(q.id)!.map((t) => `${t.ort}: ${t.text}`).join("\n  ")}`);
  process.exit(0);
}
if (process.argv.includes("--liste")) {
  for (const s of befund.funde) console.log(`${befund.neu.includes(s) ? "NEU    " : "bekannt"} ${zeile(s)}`);
  console.log(`\n${befund.funde.length} Funde, davon ${befund.funde.length - befund.neu.length} bekannt`);
  process.exit(0);
}

let n = 0;
const test = (name: string, f: () => void) => (f(), n++, console.log(`✓ ${name}`));

test("Selbstprobe Wortliste: jedes Fachwort trifft in seinen Beispielsätzen, nicht in den Nachbarwörtern – und kein „statt“ trägt selbst ein Fachwort", () => {
  assert.ok(FACHWOERTER.length >= 20, `nur ${FACHWOERTER.length} Fachwörter`);
  assert.equal(new Set(FACHWOERTER.map((f) => f.wort)).size, FACHWOERTER.length, "Nennformen sind eindeutig");
  for (const f of FACHWOERTER) {
    assert.ok(f.statt.trim() && f.grund.trim() && f.beispiele.length > 0, `${f.wort}: statt, grund und ein Beispiel gehören dazu`);
    assert.ok(!f.muster.global, `${f.wort}: Muster ohne „g“ (sonst merkt sich test() die Stelle)`);
    for (const satz of f.beispiele) assert.ok(fachwoerterIn(satz).some((x) => x.wort === f.wort), `${f.wort}: nicht gefunden in „${satz}“`);
    for (const satz of f.ohne ?? []) assert.deepEqual(fachwoerterIn(satz).filter((x) => x.wort === f.wort), [], `${f.wort}: trifft fälschlich in „${satz}“`);
    assert.deepEqual(fachwoerterIn(f.statt).map((x) => x.treffer), [], `${f.wort}: „statt“ enthält selbst ein Fachwort`);
  }
  // Reihenfolge wie im Text, die gefundene Form steht dabei; ein Text ohne Fachwort bleibt ohne Fund
  assert.deepEqual(fachwoerterIn("Netz-Kern: die Regionen").map((x) => [x.wort, x.treffer, x.position]), [["Netz", "Netz", 0], ["Kern", "Kern", 5], ["Region", "Regionen", 15]]);
  assert.deepEqual(fachwoerterIn("Zeichne ein Rechteck und zieh die Fläche hoch."), []);
  assert.deepEqual(fachwoerterIn(""), []);
  // Zweimal gefragt, zweimal dieselbe Antwort (kein gemerkter Stand im Muster)
  assert.deepEqual(fachwoerterIn("Region Region"), fachwoerterIn("Region Region"));
  assert.equal(fachwoerterIn("Region Region").length, 2);
});

test("Selbstprobe Quelltext-Leser: nimmt JSX-Text, sichtbare Attribute, Vorlagen und Meldungen – lässt Kommentare, Importe, Typen, Vergleiche, Klassen, Test-Ids, Suchbegriffe, Befehls-Ids und Kern-Aufträge aus", () => {
  const probe = `
    // Kommentar mit Region und Boolean
    import { x } from "../kern/Topologie.ts";
    type Art = "Handle" | "Normale";
    export const EINTRAG = { id: "koerper.boolean", name: "Fläche hochziehen", suchbegriffe: ["extrude", "Extrusion"], beschreibung: \`Höhe \${1} mm tippen\` };
    export function Karte({ art }: { art: Art }) {
      if (art === "Handle") throw new Error("Die Höhe darf nicht 0 sein");
      if (art === "Normale") throw new NetzFehler("nicht-manifold", "Das Teil ist offen");
      void kern.anfrage("tessellieren", { handle: 1 });
      nutzerStarten("netz.boolean");
      return (
        <div class="Solid karte" data-testid="Mesh" title="Wand verschieben" aria-label="Aushöhlen" aria-hidden="true">
          Teile verbinden
          <input placeholder="Was möchtest du machen?" onInput={() => (meldung.value = { text: "Gespeichert", art: "info" })} />
          {art === "Normale" ? "Kanten weicher machen" : null}
        </div>
      );
    }`;
  const { alle, teile } = literale("probe.tsx", probe);
  assert.deepEqual([...teile], ["EINTRAG", "Karte"]);
  assert.deepEqual(alle.map((l) => `${l.teil}: ${l.text}`), [
    "EINTRAG: Fläche hochziehen",
    "EINTRAG: Höhe … mm tippen",
    "Karte: Die Höhe darf nicht 0 sein",
    "Karte: Das Teil ist offen",
    "Karte: Wand verschieben",
    "Karte: Aushöhlen",
    "Karte: Teile verbinden",
    "Karte: Was möchtest du machen?",
    "Karte: Gespeichert",
    "Karte: info",
    "Karte: Kanten weicher machen",
  ]);
  assert.deepEqual(alle.flatMap((l) => fachwoerterIn(l.text)), [], "kein Fachwort aus dem Ausgelassenen");
  assert.equal(alle[0].zeile, 5, "Zeile der Stelle");
  // … und ein Fachwort an sichtbarer Stelle fällt auf, jede Art für sich
  const mit = (zusatz: string) => literale("probe.tsx", `export const A = () => <p title="ok">${zusatz}</p>;`).alle.flatMap((l) => fachwoerterIn(l.text).map((f) => f.wort));
  assert.deepEqual(mit("Region anklicken"), ["Region"], "JSX-Text");
  assert.deepEqual(mit('<b aria-label="Boolean" />'), ["Boolean"], "sichtbares Attribut");
  assert.deepEqual(mit("{fehler(`Kein ${x} Volumenkörper`)}"), ["Volumenkörper"], "Vorlage");
  assert.deepEqual(mit('{k.frage({ hinweis: "Normale wählen" })}'), ["Normale"], "Feld eines Befehls");
  assert.deepEqual(mit("{name}: Körper folgt (Push/Pull)"), ["Push/Pull"], "Text nach einem Einschub, der mit „: “ beginnt");
  assert.deepEqual(literale("probe.ts", 'export const W = [".karte", "#kopf", "[data-befehl-suche]", ":hover", "::before"];').alle, [], "CSS-Wähler bleiben außen vor");
});

test("Selbstprobe zusammengesetzte Texte: Vorlagen mit festen Einschüben, „a“ + „b“ und JSX-Text mit Text-Ausdrücken daneben zählen als der Text, der sichtbar wird", () => {
  const gelesen = (code: string) => literale("probe.tsx", code).alle.map((l) => l.text);
  const woerter = (code: string) => gelesen(code).flatMap((t) => fachwoerterIn(t).map((f) => f.treffer));
  // Fest Eingesetztes gehört zum Text – Stück für Stück gelesen fielen „Rechen…“ und „kern“ beide durch
  assert.deepEqual(gelesen('export const A = () => <p title={`Rechen${"kern"}`} />;'), ["Rechenkern"], "Vorlage");
  assert.deepEqual(gelesen('export const t = "Rechen" + "kern";'), ["Rechenkern"], "Verkettung");
  assert.deepEqual(gelesen('export const t = ("Rechen" as const) + `kern${`e${("n")}`}`;'), ["Rechenkernen"], "verschachtelt, geklammert, mit Typ");
  assert.deepEqual(gelesen('export const A = () => <p>Rechen{"kern"} startet{" "}<b>gleich</b></p>;'), ["Rechenkern startet", "gleich"], "JSX-Text mit festem Ausdruck");
  assert.deepEqual(gelesen("export const A = () => (\n  <p>\n    Szenen\n    {`bäume`}\n    {/* Kommentar */}n\n  </p>\n);"), ["Szenenbäumen"], "JSX über Zeilen: Einrückung und Zeilenwechsel fallen weg wie beim Zeigen");
  // Einschübe mit Wert bleiben „…“ und werden für sich gelesen; ein Ausdruck ohne Text beendet das JSX-Stück
  assert.deepEqual(gelesen('export const t = `${a ? "Region" : "Fläche"} wählen`;'), ["… wählen", "Region", "Fläche"]);
  assert.deepEqual(gelesen('export const t = "Kein " + n + " Rechen" + `kern ${m ?? "frei"}`;'), ["Kein … Rechenkern …", "frei"]);
  assert.deepEqual(gelesen('export const A = () => <p>Netz {n} Rechen{`kern ${"läuft"}`}</p>;'), ["Netz", "Rechenkern läuft"]);
  assert.deepEqual(gelesen("export const t = 1 + n;"), [], "Rechnung ohne Text");
  // … und so fällt das Fachwort auf
  assert.deepEqual(woerter('export const A = () => <p title={`Rechen${"kern"}`}>Szenen{"bäume"}</p>;'), ["Rechenkern", "Szenenbäume"]);
  assert.deepEqual(woerter('export const t = "Rechen" + "kern" + "en";'), ["Rechenkernen"]);
});

test("Selbstprobe Prüfung: ein neues Fachwort fällt mit Quelle und Ort auf, eine bekannte Stelle nicht, eine erledigte bekannte Zeile wird verlangt zu streichen", () => {
  const t = new Map<string, Text[]>([
    ["tour", [{ ort: "Schritt 3", text: "Aus der Region wird ein Körper" }, { ort: "Schritt 4", text: "Zieh die Fläche hoch" }]],
    ["export", [{ ort: "Zeile 7", text: "Vernetzung offen" }]],
  ]);
  const ohne = pruefen(t, []);
  assert.deepEqual(ohne.neu.map((s) => [s.quelle, s.ort, s.wort, s.treffer]), [["tour", "Schritt 3", "Region", "Region"], ["export", "Zeile 7", "Tessellierung", "Vernetzung"]]);
  assert.match(zeile(ohne.neu[0]), /^tour \(Schritt 3\): „Region“ → Fläche .*\n\s+in: „Aus der Region wird ein Körper“$/);
  const b: Bekannt = { quelle: "export", wort: "Tessellierung", stelle: "Vernetzung offen", grund: "Probe" };
  assert.deepEqual(pruefen(t, [b]).neu.map((s) => s.quelle), ["tour"], "bekannt deckt genau seine Stelle");
  assert.deepEqual(pruefen(t, [{ ...b, quelle: "tour" }]).erledigt.length, 1, "andere Quelle: trifft nicht zu");
  assert.deepEqual(pruefen(t, [{ ...b, wort: "Netz" }]).erledigt.length, 1, "anderes Wort: trifft nicht zu");
  assert.deepEqual(pruefen(new Map([["export", [{ ort: "Zeile 7", text: "Lücken beim Zerlegen in Dreiecke" }]]]), [b]).erledigt, [b], "umformuliert: die Zeile ist zu streichen");
});

test("Selbstprobe Ausnahmen: eine bekannte Stelle deckt genau ihre Zahl von Vorkommen (Standard 1), ein Vorkommen genau eine Stelle", () => {
  const t = (...xs: string[]) => new Map<string, Text[]>([["seiten", xs.map((text, i) => ({ ort: `Zeile ${i + 1}`, text }))]]);
  const r: Bekannt = { quelle: "seiten", wort: "Region", stelle: "Regionen", grund: "Probe" };
  const zahlen = (p: Befund) => [p.neu, p.mehrdeutig, p.zuViele, p.zuWenige, p.erledigt].map((x) => x.length);
  assert.deepEqual(zahlen(pruefen(t("1 · 1 Regionen"), [r])), [0, 0, 0, 0, 0], "genau eines: gedeckt");
  // Ein zweites passendes Vorkommen – in einem neuen Text oder im selben Satz – fällt auf
  let p = pruefen(t("1 · 1 Regionen", "Regionen auswählen"), [r]);
  assert.deepEqual(p.zuViele.map((z) => [z.stelle, z.vorkommen.map((v) => v.ort)]), [[r, ["Zeile 1", "Zeile 2"]]]);
  assert.match(zuVieleText(p.zuViele[0]), /^seiten · Region · „Regionen“ deckt 2 Vorkommen statt 1 – das hinzugekommene umformulieren/);
  assert.deepEqual(zahlen(pruefen(t("1 · 1 Regionen, die Region"), [r])), [0, 0, 1, 0, 0], "zweites Vorkommen im selben Satz");
  // anzahl: so viele gehören zur Stelle – nicht mehr und nicht weniger
  const r2: Bekannt = { ...r, anzahl: 2 };
  assert.deepEqual(zahlen(pruefen(t("1 · 1 Regionen", "2 Regionen"), [r2])), [0, 0, 0, 0, 0]);
  assert.deepEqual(zahlen(pruefen(t("1 · 1 Regionen", "2 Regionen", "3 Regionen"), [r2])), [0, 0, 1, 0, 0]);
  p = pruefen(t("1 · 1 Regionen"), [r2]);
  assert.deepEqual(zahlen(p), [0, 0, 0, 1, 0], "eines ist weg");
  assert.match(zuWenigeText(p.zuWenige[0]), /deckt nur noch 1 von 2 Vorkommen – „anzahl“ senken/);
  assert.deepEqual(pruefen(t("Zeichne ein Rechteck"), [r]).erledigt, [r], "ohne Vorkommen: aufräumen");
  // Passen zwei Stellen auf ein Vorkommen, ist es mehrdeutig – gemeldet wird nur das (beide zählen es, keine ist „erledigt“)
  const r3: Bekannt = { ...r, stelle: "1 · 1 Regionen" };
  p = pruefen(t("1 · 1 Regionen"), [r, r3]);
  assert.deepEqual(p.mehrdeutig.map((m) => [m.vorkommen.ort, m.stellen]), [["Zeile 1", [r, r3]]]);
  assert.deepEqual(zahlen(p), [0, 1, 0, 0, 0]);
  assert.match(mehrdeutigText(p.mehrdeutig[0]), /passt zu 2 bekannten Stellen: „Regionen“, „1 · 1 Regionen“ – die Stellen genauer fassen/);
  // Mit der echten Liste, für jede bekannte Stelle: ein neuer Text mit ihrem Stück (etwa „Regionen auswählen“ neben
  // „DEINE TEILE 1 · 1 Regionen“ in der Teileliste) und ihr Stück ein zweites Mal im selben Satz fallen auf
  for (const b of BEKANNT) {
    const eigene = texte.get(b.quelle)!;
    const neuerText = new Map([[b.quelle, [...eigene, { ort: "Probe", text: `${b.stelle} auswählen` }]]]);
    const imSatz = new Map([[b.quelle, eigene.map((x) => (x.text.includes(b.stelle) ? { ...x, text: `${x.text} ${b.stelle}` } : x))]]);
    for (const [wie, probe] of [["neuer Text", neuerText], ["im selben Satz", imSatz]] as const) assert.ok(pruefen(probe, BEKANNT).zuViele.some((z) => z.stelle === b), `${stelleText(b)}: ein weiteres Vorkommen (${wie}) bliebe unbemerkt`);
  }
});

test("Selbstprobe Werkstatt-Verweis: „(Werkstatt: „Erzeuger“)“ zählt nur mit einem echten Namen der Werkstatt, der Rest des Satzes wird geprüft", () => {
  assert.ok(WERKSTATT_NAMEN.has("Erzeuger") && WERKSTATT_NAMEN.has("Szene"), "Reiter „Erzeuger“ und Panel „Szene“ der Werkstatt");
  const woerter = (t: string) => fachwoerterIn(ohneWerkstattVerweis(t)).map((f) => f.treffer);
  assert.deepEqual(woerter("findest du unter „Fertige Teile“ (Werkstatt: „Erzeuger“) und in der Suche"), []);
  assert.deepEqual(woerter("in der Liste „Deine Teile“ (Werkstatt: „Szene“)"), []);
  assert.deepEqual(woerter("unter „Fertige Teile“ (Werkstatt: „Region“)"), ["Region"], "kein Name der Werkstatt");
  assert.deepEqual(woerter("unter (Werkstatt: „Erzeuger bearbeiten“)"), ["Erzeuger"], "nur der Name selbst, kein längerer Text");
  assert.deepEqual(woerter("Erzeuger (Werkstatt: „Erzeuger“)"), ["Erzeuger"], "das Wort außerhalb der Klammer zählt");
  assert.deepEqual(woerter("unter „Erzeuger“ und in der Suche"), ["Erzeuger"], "ohne Klammer kein Verweis");
});

test("Werkstatt-Texte stehen nur im Nein-Zweig von „inGefuehrt()“ (oder sind die Katalog-Beschreibung) – der Wächter lässt sie aus, „Geführt“ zeigt sie nie", () => {
  const probe = `
    const WERKSTATT_TEXTE = { a: "Netzkörper wählen", b: (n: string) => \`\${n} Netze\` } as const;
    export const gut = () => (inGefuehrt() ? "STL-Teil wählen" : WERKSTATT_TEXTE.a);
    export const auchGut = (n: string) => (inGefuehrt() ? \`\${n} STL-Teile\` : n === "" ? WERKSTATT_TEXTE.a : WERKSTATT_TEXTE.b(n));
    export const KATALOG = { id: "x", beschreibung: WERKSTATT_TEXTE.a };
    export const ohneFrage = () => WERKSTATT_TEXTE.a;
    export const verdreht = () => (inGefuehrt() ? WERKSTATT_TEXTE.a : "STL-Teil wählen");
    export const andereFrage = (gefuehrt: boolean) => (gefuehrt ? "STL-Teil wählen" : WERKSTATT_TEXTE.a);
    export const versteckt = { titel: WERKSTATT_TEXTE.a };`;
  assert.deepEqual(werkstattBezuege("probe.ts", probe).map((b) => `${b.zeile}:${b.erlaubt}`), ["3:true", "4:true", "4:true", "5:true", "6:false", "7:false", "8:false", "9:false"]);
  const dateien = mitWerkstattTexten();
  assert.ok(dateien.length >= 25, `nur ${dateien.length} Dateien mit WERKSTATT_TEXTE`);
  const falsch = dateien.flatMap((d) => werkstattBezuege(d).filter((b) => !b.erlaubt).map((b) => `${d}:${b.zeile}`));
  assert.deepEqual(falsch, [], `WERKSTATT_TEXTE außerhalb des Nein-Zweigs von inGefuehrt() – so stünde ein Werkstatt-Text auch in „Geführt“:\n  ${falsch.join("\n  ")}`);
  // Jede gelesene Quelle mit Werkstatt-Texten lässt genau diese Konstante aus (sonst läse der Wächter sie)
  for (const q of ANFAENGERWEG) if (dateien.includes(q.id)) assert.ok(texte.get(q.id)!.every((t) => !t.ort.startsWith("WERKSTATT_TEXTE,")), `${q.id}: liest WERKSTATT_TEXTE`);
});

test("Selbstprobe Pfad: der Ordner formwerk/ kommt dekodiert aus der Adresse des Skripts – auch mit Leerzeichen und Umlauten", () => {
  assert.equal(wurzelVon("file:///home/nutzer/Mein%20Projekt/formwerk/scripts/alltagssprache-test.ts"), "/home/nutzer/Mein Projekt/formwerk/");
  assert.equal(wurzelVon("file:///home/nutzer/K%C3%BCche/formwerk/scripts/alltagssprache-test.ts"), "/home/nutzer/Küche/formwerk/");
  assert.ok(existsSync(join(WURZEL, "scripts", "alltagssprache-test.ts")), `WURZEL zeigt nicht auf formwerk/: ${WURZEL}`);
});

test("Werkstattwörter (Rundung, Fase, Bohrung …) bleiben, weil „Geführt“ sie erklärt: der Befehl trägt einen Alltagsnamen ohne Fachwort", () => {
  for (const w of WERKSTATTWOERTER) {
    assert.equal(befehl(w.befehl)?.name, w.wort, `${w.wort}: der Befehl ${w.befehl} heißt anders`);
    const alltag = ALLTAG[w.befehl];
    assert.ok(alltag && alltag !== w.wort, `${w.wort}: ohne Alltagsname steht das Wort in „Geführt“ unerklärt da`);
    assert.deepEqual(fachwoerterIn(alltag), [], `${w.wort}: die Erklärung „${alltag}“ trägt selbst ein Fachwort`);
    assert.deepEqual(fachwoerterIn(w.wort), [], `${w.wort} steht zugleich in der Liste der Fachwörter`);
  }
});

test(`Der Anfängerweg hat ${ANFAENGERWEG.length} Quellen, jede mit Grund und Texten; „Geführt“ bietet auf dem Weg die erwarteten Werkzeuge an`, () => {
  assert.equal(new Set(ANFAENGERWEG.map((q) => q.id)).size, ANFAENGERWEG.length, "Quellen sind eindeutig");
  for (const q of ANFAENGERWEG) {
    assert.ok(q.grund.length > 20, `${q.id}: Grund fehlt`);
    assert.ok(texte.get(q.id)!.length > 0, `${q.id}: keine Texte gelesen`);
  }
  // Stichproben: die Quellen liefern wirklich, was ein Anfänger sieht
  const hat = (quelle: string, stueck: string) => texte.get(quelle)!.some((t) => t.text.includes(stueck));
  assert.ok(hat("tour", "Willkommen"), "Einführung");
  assert.ok(hat("hilfe", "Zeichne ein Rechteck auf den Boden"), "Hilfe „Das erste Teil“");
  assert.ok(hat("anleitungen", "Fertige Teile"), "Anleitungen");
  assert.ok(hat("src/app/ui/Gefuehrt.tsx", "WAS MÖCHTEST DU TUN?") && hat("src/app/ui/Gefuehrt.tsx", "Was möchtest du machen?"), "JSX-Text und Attribut aus „Geführt“");
  assert.ok(hat("src/werkzeuge/grundwerkzeuge.ts", "Gegenecke setzen") && hat("src/werkzeuge/grundwerkzeuge.ts", "Die Höhe darf nicht 0 sein"), "Hinweis und Fehlermeldung eines Befehls");
  assert.ok(hat("src/werkzeuge/bohrung.ts", "ebene Fläche anklicken") && hat("src/export/befehl.ts", "Enter speichert"), "Loch und Export");
  assert.ok(hat("src/app/hinweise.ts", "hat ihren Ort verloren") && hat("src/app/hinweise.ts", "Neu platzieren"), "Hinweise und ihre Knöpfe");
  assert.ok(hat("plugins", "Gridfinity"), "Plugins des Erststarts");
  assert.ok(hat("src/app/ui/Masse.tsx", "gleichmäßig skalieren") && hat("src/app/ui/KoerperMasse.tsx", "Körper folgt"), "Satz am Feld der Maß-Etiketten (auch hinter einem Einschub)");
  const angeboten = new Set(texte.get("gefuehrt-werkzeuge")!.map((t) => t.ort.split(" ")[0]));
  for (const id of ["kurven.rechteck", "koerper.hochziehen", "koerper.loch", "koerper.bohrung", "bearbeiten.rundung"]) assert.ok(angeboten.has(id), `${id} fehlt unter „Was möchtest du tun?“`);
  assert.ok(texte.get("fertige-teile")!.some((t) => t.text === "Quader"), "Quader unter „Fertige Teile“");
  // Ein importiertes STL-Teil: seine Werkzeuge stehen unter „Was möchtest du tun?“ und ihre Beschreibung wird mitgelesen
  for (const id of ["netz.reparieren", "netz.schneiden", "netz.boolean", "netz.umwandeln"]) assert.ok(angeboten.has(id), `${id} fehlt für ein STL-Teil`);
  assert.ok(hat("src/app/ui/Seiten.tsx", "STL-Teil reparieren") && hat("src/app/ui/Seiten.tsx", "STL-Teil an einer Ebene schneiden"), "Tooltips der Knöpfe eines STL-Teils");
  assert.ok(hat("src/erzeuger/inlay/befehl.ts", "gezeichnete Form"), "Ablehnungen des Inlays");
  // Werkzeuge hinter Wand ziehen, Maßen, Spiegeln, Muster, Sperren, Hüllkörper und SVG/DXF: gelesen wird der Satz für „Geführt“, der Werkstatt-Satz steht in einer Konstante, die der Wächter auslässt
  assert.ok(hat("src/werkzeuge/anordnen.ts", "oder Hilfsebene anklicken") && !hat("src/werkzeuge/anordnen.ts", "Konstruktionsebene") && !hat("src/werkzeuge/anordnen.ts", "Erzeuger bleiben"), "Spiegeln und Muster in „Geführt“");
  assert.ok(hat("src/werkzeuge/pushpull.ts", "Einstellungen des Teils ändern") && !hat("src/werkzeuge/pushpull.ts", "hält es parametrisch"), "Wand ziehen in „Geführt“");
  assert.ok(hat("src/werkzeuge/masse.ts", "Maße des Teils ändern") && hat("src/werkzeuge/koerpermass.ts", "zum Ändern zwei Flächen wählen") && !hat("src/werkzeuge/koerpermass.ts", "Push/Pull"), "Maße in „Geführt“");
  assert.ok(hat("src/werkzeuge/sperre.ts", "STL-Teile") && hat("src/werkzeuge/huellkoerper.ts", "Teileliste") && hat("src/export/skizze-export.ts", "Ebene der Skizze"), "Sperren, Hüllkörper, SVG/DXF");
  assert.ok(hat("src/werkzeuge/ausschnitt.ts", "· STL-Teil") && hat("src/werkzeuge/boxschnitt.ts", "Der Schnitt ist ungültig") && hat("src/werkzeuge/ebenen.ts", "Hilfsebene") && !hat("src/werkzeuge/ebenen.ts", "Konstruktionsebene"), "Ausschnitt und Ebenen in „Geführt“");
  assert.ok(hat("src/netz/befehle.ts", "STL-Teil wählen") && hat("src/netz/objekte.ts", "STL-Teil gewählt") && hat("src/netz/manifold.ts", "STL-Teile überschneiden sich nicht"), "Meldungen eines STL-Teils (Befehle, Reparieren, Verbinden)");
  // Werkstatt und „Geführt“ getrennt: gelesen wird die Fassung für „Geführt“, der Wortlaut der Werkstatt (WERKSTATT_TEXTE) nicht
  assert.ok(hat("src/import/einfuegen.ts", "1 STL-Teil") && !hat("src/import/einfuegen.ts", "Netzkörper"), "Import: „STL-Teil“ in „Geführt“, „Netzkörper“ nur in der Werkstatt");
  assert.ok(hat("src/werkzeuge/grundwerkzeuge.ts", "Gezeichnete Fläche zum Hochziehen anklicken") && !hat("src/werkzeuge/grundwerkzeuge.ts", "Region zum Hochziehen"), "Hochziehen: die Frage für „Geführt“");
  assert.ok(hat("src/export/formate.ts", "Rundungen weichen bis 0,02 %") && !hat("src/export/formate.ts", "Sehnenfehler"), "Export: Feinheit für „Geführt“");
  const hochziehen = texte.get("gefuehrt-werkzeuge")!.find((t) => t.ort.startsWith("koerper.hochziehen "));
  assert.equal(hochziehen?.text, ALLTAG_BESCHREIBUNG["koerper.hochziehen"], "Katalog: die Beschreibung für „Geführt“ (befehle/alltag.ts), nicht die der Werkstatt");
  assert.ok(hat("alltag-beschreibungen", "STL-Teil dicht machen"), "Beschreibungen für „Geführt“");
});

test("Kein Fachwort auf dem Anfängerweg – außer an den bekannten Stellen, und dort nicht mehr als bekannt", () => {
  assert.equal(befund.neu.length, 0, `Fachwörter auf dem Anfängerweg – umformulieren (hinter dem Pfeil steht das Alltagswort, die Liste ist src/befehle/woerter.ts):\n  ${befund.neu.map(zeile).join("\n  ")}`);
  assert.equal(befund.zuViele.length, 0, `mehr Vorkommen als bekannt:\n  ${befund.zuViele.map(zuVieleText).join("\n  ")}`);
  assert.equal(befund.mehrdeutig.length, 0, `mehrdeutig:\n  ${befund.mehrdeutig.map(mehrdeutigText).join("\n  ")}`);
});

test("BEKANNT ehrlich: jede Stelle trägt ihr Fachwort noch so oft wie angegeben; keine Ausnahme in den Quellen, die nur für Anfänger geschrieben sind; die Liste wächst nicht", () => {
  const quellen = new Map(ANFAENGERWEG.map((q) => [q.id, q]));
  for (const b of BEKANNT) {
    assert.ok(quellen.has(b.quelle), `BEKANNT nennt eine unbekannte Quelle: ${b.quelle}`);
    assert.ok(FACHWOERTER.some((f) => f.wort === b.wort), `BEKANNT nennt ein unbekanntes Fachwort: ${b.wort}`);
    assert.ok(b.grund.length > 10, `${b.quelle} „${b.stelle}“: Grund fehlt`);
    assert.ok(!quellen.get(b.quelle)!.streng, `${b.quelle} ist nur für Anfänger geschrieben – dort wird umformuliert, nicht ausgenommen („${b.stelle}“)`);
    assert.ok(b.anzahl === undefined || (Number.isInteger(b.anzahl) && b.anzahl >= 2), `${stelleText(b)}: „anzahl“ nur ab 2 angeben (ohne Angabe gilt 1)`);
  }
  assert.equal(new Set(BEKANNT.map((b) => `${b.quelle}|${b.wort}|${b.stelle}`)).size, BEKANNT.length, "BEKANNT nennt eine Stelle doppelt");
  assert.equal(befund.erledigt.length, 0, `schon ohne Fachwort – aus BEKANNT streichen (aufräumen):\n  ${befund.erledigt.map(stelleText).join("\n  ")}`);
  assert.equal(befund.zuWenige.length, 0, `weniger Vorkommen als angegeben:\n  ${befund.zuWenige.map(zuWenigeText).join("\n  ")}`);
  assert.ok(gedeckt(BEKANNT) <= BEKANNT_STAND, `BEKANNT deckt ${gedeckt(BEKANNT)} statt ${BEKANNT_STAND} Vorkommen – gewachsen: umformulieren statt eintragen`);
  assert.equal(gedeckt(BEKANNT), BEKANNT_STAND, `BEKANNT deckt nur noch ${gedeckt(BEKANNT)} Vorkommen – BEKANNT_STAND nachziehen`);
});

const zahl = [...texte.values()].reduce((a, t) => a + t.length, 0);
console.log(`\n${n} Tests grün (${ANFAENGERWEG.length} Quellen, ${zahl} Texte, ${FACHWOERTER.length} Fachwörter, ${BEKANNT.length} bekannte Stellen mit ${gedeckt(BEKANNT)} Vorkommen)`);
