// Kompaktes Parameter-Schema als Text: je Feld eine Zeile mit Name, Typ, Pflicht/Vorgabe und Grenzen – statt des
// JSON-Schemas (befehle.liste detail „schema“, erzeuger.schema; 19–67 k Zeichen). Rein, ohne node:-Importe: die CLI
// (client.ts, Textausgabe) und der MCP (formwerk_befehle detail „felder“) rendern damit dasselbe aus demselben
// JSON-Schema, das die App ohnehin liefert – die Antworten der App bleiben unverändert.
//
//   koerper.zylinder – Zylinder
//     mitte        [Zahl, Zahl, Zahl]   Pflicht
//     radius       Zahl >0 ≤10000       optional
//     hoehe        Zahl                 Pflicht
//     achse        [Zahl, Zahl, Zahl]   optional

type Json = Record<string, unknown>;

const istObjekt = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
const zahlText = (n: number) => String(Math.round(n * 1e6) / 1e6);

const TYP_MAX = 110; // Zeichen je Typangabe, dann „…“
const TIEFE_MAX = 3;

function aufloesen(s: unknown, wurzel: Json, tiefe = 0): Json {
  if (!istObjekt(s)) return {};
  const ref = typeof s.$ref === "string" ? s.$ref : undefined;
  if (ref && tiefe < 8) {
    const teile = ref.replace(/^#\/?/, "").split("/").filter(Boolean);
    let ziel: unknown = wurzel;
    for (const t of teile) ziel = istObjekt(ziel) ? ziel[t] : undefined;
    if (istObjekt(ziel)) return aufloesen({ ...ziel, ...Object.fromEntries(Object.entries(s).filter(([k]) => k !== "$ref")) }, wurzel, tiefe + 1);
  }
  return s;
}

// Grenzen eines Zahlen- oder Textfelds: „>0 ≤10000“, „≥1 ≤200“, „ganz“ steht schon im Typ
function grenzen(s: Json): string {
  const g: string[] = [];
  if (typeof s.exclusiveMinimum === "number") g.push(`>${zahlText(s.exclusiveMinimum)}`);
  else if (typeof s.minimum === "number") g.push(`≥${zahlText(s.minimum)}`);
  if (typeof s.exclusiveMaximum === "number") g.push(`<${zahlText(s.exclusiveMaximum)}`);
  else if (typeof s.maximum === "number") g.push(`≤${zahlText(s.maximum)}`);
  return g.join(" ");
}

function kuerzen(t: string, max = TYP_MAX): string {
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// Typ als kurzer Text; tiefe zählt verschachtelte Objekte
export function typText(roh: unknown, wurzel: Json, tiefe = 0): string {
  const s = aufloesen(roh, wurzel);
  if ("const" in s) return JSON.stringify(s.const);
  if (Array.isArray(s.enum)) return s.enum.map((x) => JSON.stringify(x)).join("|");
  const alt = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : undefined) as unknown[] | undefined;
  if (alt) {
    // Auswahlwerte (const) zusammenziehen, übrige Zweige einzeln; doppelte weg
    const teile = [...new Set(alt.map((x) => typText(x, wurzel, tiefe)))].filter(Boolean);
    return kuerzen(teile.join(" | "));
  }
  if (Array.isArray(s.allOf)) return kuerzen([...new Set(s.allOf.map((x) => typText(x, wurzel, tiefe)))].join(" & "));
  const t = Array.isArray(s.type) ? (s.type as string[]).join("|") : (s.type as string | undefined);
  switch (t) {
    case "number":
    case "integer": {
      const g = grenzen(s);
      return `${t === "integer" ? "ganze Zahl" : "Zahl"}${g ? ` ${g}` : ""}`;
    }
    case "string": {
      const l = typeof s.maxLength === "number" ? ` ≤${s.maxLength} Zeichen` : "";
      return `Text${l}`;
    }
    case "boolean":
      return "ja/nein";
    case "null":
      return "null";
    case "array": {
      if (Array.isArray(s.prefixItems)) return `[${s.prefixItems.map((x) => typText(x, wurzel, tiefe + 1)).join(", ")}]`;
      const von = typeof s.minItems === "number" ? s.minItems : undefined;
      const bis = typeof s.maxItems === "number" ? s.maxItems : undefined;
      const anzahl = von !== undefined && bis !== undefined ? (von === bis ? `${von}` : `${von}–${bis}`) : von !== undefined ? `≥${von}` : bis !== undefined ? `≤${bis}` : "";
      return kuerzen(`Liste${anzahl ? ` (${anzahl})` : ""} von ${typText(s.items, wurzel, tiefe + 1)}`);
    }
    case "object":
    default: {
      if (istObjekt(s.properties)) {
        if (tiefe >= TIEFE_MAX) return "Objekt";
        const pflicht = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
        const namen = Object.keys(s.properties);
        const kopf = namen.slice(0, 7).map((n) => `${n}${pflicht.has(n) ? "" : "?"}`);
        return `{${kopf.join(", ")}${namen.length > 7 ? ", …" : ""}}`;
      }
      if (t === "object") {
        // freie Zuordnung Name → Wert; ohne Angabe zum Wert („beliebig“) genügt „Objekt“
        const w = istObjekt(s.additionalProperties) && Object.keys(s.additionalProperties).length ? typText(s.additionalProperties, wurzel, tiefe + 1) : "";
        return w ? `Objekt {Name: ${w}}` : "Objekt";
      }
      return t ?? "beliebig";
    }
  }
}

const wertText = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : kuerzen(JSON.stringify(v) ?? String(v), 40));

export interface FeldZeile {
  name: string;
  typ: string;
  pflicht: boolean;
  vorgabe?: unknown;
  beschreibung?: string;
}

// Felder eines Objekt-Schemas. standard: Vorgabewerte außerhalb des Schemas (erzeuger.schema liefert sie getrennt).
export function felder(schema: unknown, standard?: Record<string, unknown>): FeldZeile[] {
  const wurzel = istObjekt(schema) ? schema : {};
  const s = aufloesen(schema, wurzel);
  // Vereinigung von Objekten (transform.verschieben: um | von+nach; transform.muster: linear | kreis): die Felder aller
  // Zweige, gleiche Namen einmal mit allen Typen („"linear" | "kreis"“); Pflicht ist, was jeder Zweig verlangt
  const zweige = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : undefined) as unknown[] | undefined;
  if (zweige && !istObjekt(s.properties)) {
    const listen = zweige.map((z) => felder(z, standard));
    const aus: FeldZeile[] = [];
    for (const liste of listen)
      for (const f of liste) {
        const x = aus.find((a) => a.name === f.name);
        if (!x) aus.push({ ...f });
        else if (!x.typ.split(" | ").includes(f.typ)) x.typ = `${x.typ} | ${f.typ}`;
      }
    for (const f of aus) f.pflicht = listen.every((l) => l.some((g) => g.name === f.name && g.pflicht));
    return aus;
  }
  const eig = istObjekt(s.properties) ? s.properties : {};
  const pflicht = new Set(Array.isArray(s.required) ? (s.required as string[]) : []);
  return Object.entries(eig).map(([name, roh]) => {
    const f = aufloesen(roh, wurzel);
    const vorgabe = standard && Object.hasOwn(standard, name) ? standard[name] : "default" in f ? f.default : undefined;
    return {
      name,
      typ: typText(roh, wurzel),
      pflicht: pflicht.has(name) && vorgabe === undefined,
      ...(vorgabe !== undefined && { vorgabe }),
      ...(typeof f.description === "string" && { beschreibung: f.description }),
    };
  });
}

// Eine Zeile je Feld, Spalten ausgerichtet
export function felderText(zeilen: readonly FeldZeile[], einzug = "  "): string[] {
  if (!zeilen.length) return [`${einzug}(keine Felder)`];
  const bn = Math.max(...zeilen.map((f) => f.name.length));
  // Spaltenbreite nach den kurzen Typen; ein ausnahmsweise langer Typ ragt über die Spalte hinaus
  const bt = Math.max(...zeilen.map((f) => (f.typ.length <= 40 ? f.typ.length : 0)));
  return zeilen.map((f) => {
    const status = f.vorgabe !== undefined ? `Vorgabe ${wertText(f.vorgabe)}` : f.pflicht ? "Pflicht" : "optional";
    const hinweis = f.beschreibung ? `  – ${kuerzen(f.beschreibung.replace(/\s+/g, " "), 90)}` : "";
    return `${einzug}${f.name.padEnd(bn)}  ${f.typ.padEnd(bt)}  ${status}${hinweis}`;
  });
}

// Ein Eintrag aus befehle.liste detail „schema“ ({id, name, zweck, rolle, parameter: JSON-Schema})
export interface SchemaEintrag {
  id: string;
  name?: string;
  zweck?: string;
  parameter?: unknown;
}
export function befehlSchemaText(e: SchemaEintrag): string[] {
  const kopf = `${e.id}${e.name ? ` – ${e.name}` : ""}`;
  return [kopf, ...felderText(felder(e.parameter))];
}

// Befehle ohne Parameter-Schema: sie laufen über Antworten (Ablauf und Beispiel: Skript-Hilfe)
export const OHNE_SCHEMA_CLI = "kein parameter-Schema – dieser Befehl nimmt Antworten (Ablauf: formwerk-cli befehle --ids <id> --ablauf)";
export const OHNE_SCHEMA_MCP = 'kein parameter-Schema – dieser Befehl nimmt antworten (Ablauf: formwerk_befehle {ids: ["<id>"], detail: "hilfe"})';

export function befehleSchemaText(liste: readonly SchemaEintrag[], ohne: readonly string[] = [], hinweis = OHNE_SCHEMA_CLI): string[] {
  const z: string[] = [];
  for (const e of liste) z.push(...befehlSchemaText(e));
  for (const id of ohne) z.push(`${id}: ${hinweis}`);
  return z;
}

// Eintrag aus erzeuger.schema ({art, version, parameter: JSON-Schema, standard, rollen})
export interface ErzeugerSchemaEintrag {
  art: string;
  version?: number;
  parameter?: unknown;
  standard?: Record<string, unknown>;
  rollen?: readonly string[];
}
export function erzeugerSchemaText(e: ErzeugerSchemaEintrag): string[] {
  const kopf = `${e.art}${e.version !== undefined ? ` (Version ${e.version})` : ""}`;
  return [kopf, ...felderText(felder(e.parameter, e.standard)), ...(e.rollen?.length ? [`  Rollen: ${e.rollen.join(", ")}`] : [])];
}
