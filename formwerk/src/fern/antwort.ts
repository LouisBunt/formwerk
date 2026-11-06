// Fern-Antworten (kritik §4.8): die offene Frage eines Befehls als reine Daten (AnforderungBild, mit Beispielen in
// Kurzschrift) und die Auslegung einer Skript-Antwort zur Antwort des Befehls-Rahmens. Die Regeln der Kurzschrift
// stehen bei SkriptAntwort in protokoll.ts; hier werden sie umgesetzt – rein, ohne eval (Zahlen über zahlLesen,
// dieselbe Logik wie die Befehlsleiste), ohne Oberfläche und ohne Kern. Nutzer: szene.lesen und die Fern-Befehle.
//
// Wo zwei Regeln dasselbe Wort meinen könnten, gilt die Reihenfolge aus protokoll.ts. Erlaubt die Anforderung die
// erste Deutung nicht („fertig“ ohne fertigErlaubt, „x“ ohne Achsen), wird noch eine gleichnamige Option versucht –
// erst dann passt die Antwort nicht.
//
// Felder (G2a): „feld=wert“ und { feld, wert } legen nur den Wert aus (Zahl, Text, an/aus) – was daraus wird
// („werte“, „text“ oder „feld“), entscheidet feldAntwort im Rahmen, dieselbe Logik wie für die Oberfläche.

import {
  type Anforderung,
  type Antwort,
  type Feld,
  feldAntwort,
  feldArt,
  feldId,
  type FeldWert,
  feldSuchen,
  feldWertPruefen,
  infoZeilen,
  leistenText,
  leistenZahlen,
  type Punkt,
  werteFuerFelder,
  zahlLesen,
} from "../befehle/rahmen.ts";
import { normal } from "../befehle/register.ts";
import type { AnforderungBild, FeldBild, SkriptAntwort, Vec3, WahlGruppeBild, WahlOptionBild } from "./protokoll.ts";

// Was über den Draht geht: die Anforderung ohne ihre Funktionen (und ohne die Greifen-Teile der Oberfläche)
export type AnforderungDaten = Omit<Anforderung, "beantworten" | "beiBewegung" | "beiEingabe">;

export type Auslegung = { ok: true; antwort: Antwort } | { ok: false; grund: string };
export interface AuslegungsHilfe {
  objektDa?: (id: string) => boolean; // Objekt- oder Regions-Id vorhanden? (ohne: nicht geprüft)
}

const BEISPIELE_MAX = 8;

// ── Abbild ───────────────────────────────────────────────────────────────────────────────────────────────

function feldBild(f: Feld): FeldBild {
  return {
    name: f.name,
    ...(f.einheit !== undefined && { einheit: f.einheit }),
    ...(f.wert !== undefined && { wert: f.wert }),
    ...(f.leer !== undefined && { leer: f.leer }),
    ...(f.platzhalter !== undefined && { platzhalter: f.platzhalter }),
    ...(f.id !== undefined && { id: f.id }),
    ...(f.art !== undefined && { art: f.art }),
    ...(f.text !== undefined && { text: f.text }),
    ...(f.an !== undefined && { an: f.an }),
    ...(f.ort !== undefined && { ort: f.ort }),
    ...(f.abschnitt !== undefined && { abschnitt: f.abschnitt }),
    ...(f.min !== undefined && { min: f.min }),
    ...(f.max !== undefined && { max: f.max }),
    ...(f.schritt !== undefined && { schritt: f.schritt }),
    ...(f.startwert !== undefined && { startwert: f.startwert }), // fester Startwert des Feldes (F13)
    ...(f.endungen !== undefined && { endungen: [...f.endungen] }),
  };
}

function optionBild(o: { wert: string; name: string; taste?: string; an?: boolean; hinweis?: string; gesperrt?: boolean }): WahlOptionBild {
  return {
    wert: o.wert,
    name: o.name,
    ...(o.taste !== undefined && { taste: o.taste }),
    ...(o.an && { an: true }),
    ...(o.hinweis !== undefined && { hinweis: o.hinweis }),
    ...(o.gesperrt && { gesperrt: true }),
  };
}

function gruppeBild(g: NonNullable<AnforderungDaten["gruppen"]>[number]): WahlGruppeBild {
  return { id: g.id, name: g.name, ...(g.taste !== undefined && { taste: g.taste }), optionen: g.optionen.map(optionBild) };
}

// „feld=wert“ als Beispiel: Schalter mit dem Gegenteil des aktuellen Zustands, Texte und Pfade in Anführungszeichen
function feldBeispiel(x: Feld): string {
  const art = feldArt(x);
  if (art === "schalter") return `${feldId(x)}=${x.an ? "aus" : "an"}`;
  if (art === "text" || art === "datei") return `${feldId(x)}="<${x.name}>"`;
  return `${feldId(x)}=<${x.name}>`;
}

// Kurzschrift, die jetzt passt – für Menschen und LLMs, die die Frage beantworten wollen
export function beispiele(f: AnforderungDaten): string[] {
  const b: string[] = [];
  if (f.punkt) b.push("@x,y,z");
  const zahlen = leistenZahlen(f);
  if (zahlen.length) b.push(zahlen.map((x) => `<${x.name}>`).join(" "));
  const text = leistenText(f);
  if (text) b.push(`"<${text.name}>"`);
  // Die übrigen Felder einzeln – höchstens zwei, damit Optionen sichtbar bleiben
  for (const x of f.felder.filter((x) => x !== text && !zahlen.includes(x)).slice(0, 2)) b.push(feldBeispiel(x));
  if (f.fertigErlaubt) b.push("fertig");
  if (f.achsen) b.push("x");
  for (const o of f.wahl ?? []) if (!o.gesperrt) b.push(o.wert);
  for (const g of f.gruppen ?? []) {
    const o = g.optionen.find((x) => !x.an && !x.gesperrt) ?? g.optionen.find((x) => !x.gesperrt);
    if (o) b.push(`${g.id}=${o.wert}`);
  }
  return b.slice(0, BEISPIELE_MAX);
}

export function anforderungBild(f: AnforderungDaten, befehl: string): AnforderungBild {
  return {
    befehl,
    quelle: f.quelle ?? "nutzer",
    hinweis: f.hinweis,
    punkt: f.punkt,
    felder: f.felder.map(feldBild),
    fertigErlaubt: f.fertigErlaubt,
    achsen: !!f.achsen,
    wahl: (f.wahl ?? []).map(optionBild),
    gruppen: (f.gruppen ?? []).map(gruppeBild),
    info: infoZeilen(f.info).map((z) => ({ ...(z.name !== undefined && { name: z.name }), wert: z.wert })),
    ...(f.fang && { fang: [...f.fang] }),
    ...(f.basis && { basis: [...f.basis] as Vec3 }),
    ...(f.achse && { achse: { ursprung: [...f.achse.ursprung] as Vec3, richtung: [...f.achse.richtung] as Vec3 } }),
    ...(f.abgelehnt && { abgelehnt: { grund: f.abgelehnt.grund } }),
    ...(f.rueckgaengig !== undefined && { rueckgaengig: f.rueckgaengig }),
    beispiel: beispiele(f),
  };
}

// ── Auslegung ────────────────────────────────────────────────────────────────────────────────────────────

const ok = (antwort: Antwort): Auslegung => ({ ok: true, antwort });
const ZAHL = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
const FERTIG_WOERTER = new Set(["", "fertig", "enter", "ok"]);
const AN = new Set(["an", "ein", "ja", "true", "1"]);
const AUS = new Set(["aus", "nein", "false", "0"]);

interface OptionTreffer {
  wert: string;
  gruppe?: string; // fehlt: flache Option aus `wahl`
}
const trefferText = (t: OptionTreffer) => (t.gruppe ? `${t.gruppe}=${t.wert}` : t.wert);

// Text in doppelten Anführungszeichen (JSON-Escapes wie \" und \n erlaubt): undefined = kein Zitat
function zitatLesen(t: string): { text: string } | { fehler: string } | undefined {
  if (!t.startsWith('"')) return undefined;
  const kaputt = { fehler: `${t} ist kein gültiger Text in Anführungszeichen (ein " im Text als \\")` };
  if (t.length < 2 || !t.endsWith('"')) return kaputt;
  try {
    const v: unknown = JSON.parse(t);
    return typeof v === "string" ? { text: v } : kaputt;
  } catch {
    return kaputt;
  }
}

// Wert hinter „feld=“ nach der Art des Feldes (Regel 3b): Zahl wie Regel 5 („_“ = leer), an/aus, Text bzw. Pfad
// (in Anführungszeichen, ohne: der Rest bis zum Ende). Zahlen und Schalter dürfen auch in Anführungszeichen stehen.
function feldWertLesen(x: Feld, roh: string): { wert: FeldWert | null } | { fehler: string } {
  const z = zitatLesen(roh);
  if (z && "fehler" in z) return z;
  const art = feldArt(x);
  if (art === "text" || art === "datei") return { wert: z ? z.text : roh };
  const inhalt = z ? z.text.trim() : roh;
  if (art === "schalter") {
    const k = inhalt.toLowerCase();
    if (AN.has(k)) return { wert: true };
    if (AUS.has(k)) return { wert: false };
    return { fehler: `Feld „${x.name}“ ist ein Schalter – an oder aus (auch ein/aus, ja/nein, true/false, 1/0)` };
  }
  if (inhalt === "_") return { wert: null };
  const v = zahlLesen(inhalt);
  return v === null ? { fehler: `Feld „${x.name}“ nimmt eine Zahl, nicht „${inhalt}“` } : { wert: v };
}

export function antwortAuslegen(a: SkriptAntwort, f: AnforderungDaten, hilfe: AuslegungsHilfe = {}): Auslegung {
  const nein = (grund: string): Auslegung => {
    const b = beispiele(f);
    return { ok: false, grund: `${grund}${b.length ? ` – passend wäre: ${b.join(" | ")}` : ""}` };
  };
  const nimmtNicht = (was: string) => nein(`Die Frage „${f.hinweis}“ nimmt ${was}`);
  const zahlen = leistenZahlen(f); // nur sie nehmen Zahlen der Reihe nach

  function punktAus(p: { punkt: Vec3; objekt?: string; tag?: number; normale?: Vec3; fang?: string }): Auslegung {
    if (!f.punkt) return nimmtNicht("keinen Punkt");
    if (!p.punkt.every(Number.isFinite)) return nein("Punkt mit ungültigen Koordinaten");
    if (p.tag !== undefined && p.objekt === undefined) return nein("Ein Tag braucht das Objekt dazu („@x,y,z|objekt|tag“)");
    if (p.objekt !== undefined && hilfe.objektDa && !hilfe.objektDa(p.objekt)) return nein(`Objekt „${p.objekt}“ gibt es nicht (szene.lesen zeigt die Ids)`);
    let fang = p.fang;
    if (fang !== undefined && f.fang) {
      const erlaubt = f.fang.find((x) => normal(x) === normal(fang!));
      if (!erlaubt) return nein(`Fang „${fang}“ ist hier nicht erlaubt (erlaubt: ${f.fang.join(", ")})`);
      fang = erlaubt;
    }
    const punkt: Punkt = {
      p: [p.punkt[0], p.punkt[1], p.punkt[2]],
      ...(p.objekt !== undefined && { objekt: p.objekt }),
      ...(p.tag !== undefined && { tag: p.tag }),
      ...(p.normale !== undefined && { normale: [p.normale[0], p.normale[1], p.normale[2]] as Vec3 }),
      ...(fang !== undefined && { fang }),
    };
    return ok({ art: "punkt", punkt });
  }

  // Wie die Befehlsleiste (werteFuerFelder): Zahlenfelder der Leiste der Reihe nach, leere Felder (null) nehmen ihr
  // `leer`, ohne `leer` nur am Ende (dort wird gekürzt); getippte Zahlen müssen in min/max liegen
  function werteAus(werte: (number | null)[]): Auslegung {
    if (!zahlen.length) return nimmtNicht(f.felder.length ? "keine Zahlen der Reihe nach – Felder einzeln mit „feld=wert“ setzen" : "keine Zahlen");
    const r = werteFuerFelder(zahlen, werte);
    if (!r.ok) return nein(r.grund);
    for (let i = 0; i < r.antwort.length; i++) {
      if (werte[i] === null) continue;
      const p = feldWertPruefen(zahlen[i], r.antwort[i]);
      if (!p.ok) return nein(p.grund);
    }
    return ok({ art: "werte", werte: r.antwort });
  }

  // Ein Feld setzen (Regel 3b, { feld, wert }): was daraus wird, sagt feldAntwort (Rahmen)
  function feldAus(schluessel: string, wert: FeldWert | null): Auslegung {
    const r = feldAntwort(f, schluessel, wert);
    return r.ok ? ok(r.antwort) : nein(r.grund);
  }

  // Text fürs Textfeld der Leiste (Regel 2b, { text })
  function textAus(t: string): Auslegung {
    const x = leistenText(f);
    return x ? feldAus(feldId(x), t) : nimmtNicht("keinen Text");
  }

  function optionen(): (OptionTreffer & { namen: string[] })[] {
    const alle: (OptionTreffer & { namen: string[] })[] = [];
    for (const o of f.wahl ?? []) alle.push({ wert: o.wert, namen: [o.wert, o.name, ...(o.taste ? [o.taste] : [])] });
    for (const g of f.gruppen ?? []) for (const o of g.optionen) alle.push({ wert: o.wert, gruppe: g.id, namen: [o.wert, o.name, ...(o.taste ? [o.taste] : [])] });
    return alle;
  }

  // Erst der genaue Wert, dann normiert über Wert, Name und Taste – jeweils nur eindeutig
  function optionSuchen(text: string, kandidaten: (OptionTreffer & { namen: string[] })[]): { treffer?: OptionTreffer; mehrdeutig?: OptionTreffer[] } {
    const genau = kandidaten.filter((o) => o.wert === text);
    if (genau.length === 1) return { treffer: genau[0] };
    const q = normal(text);
    if (!q) return {};
    const normiert = kandidaten.filter((o) => o.namen.some((n) => normal(n) === q));
    const eindeutig = [...new Map(normiert.map((o) => [trefferText(o), o])).values()];
    if (eindeutig.length === 1) return { treffer: eindeutig[0] };
    if (eindeutig.length > 1) return { mehrdeutig: eindeutig };
    return {};
  }

  // Gruppe zu einem Namen: genau die Id, sonst normiert über Id und Name
  const gruppeSuchen = (name: string) => (f.gruppen ?? []).find((x) => x.id === name) ?? (f.gruppen ?? []).find((x) => normal(x.id) === normal(name) || normal(x.name) === normal(name));
  const gruppenListe = () => (f.gruppen?.length ? ` (Gruppen: ${f.gruppen.map((x) => x.id).join(", ")})` : "");

  function wahlAus(wert: string, gruppe?: string): Auslegung {
    if (gruppe !== undefined) {
      const g = gruppeSuchen(gruppe);
      if (!g) return nein(`Optionsgruppe „${gruppe}“ gibt es hier nicht${gruppenListe()}`);
      const r = optionSuchen(
        wert,
        optionen().filter((o) => o.gruppe === g.id),
      );
      if (r.treffer) return ok({ art: "wahl", wert: r.treffer.wert, gruppe: g.id });
      return nein(`„${wert}“ gibt es in „${g.name}“ nicht (${g.optionen.map((x) => x.wert).join(", ")})`);
    }
    const r = optionSuchen(wert, optionen());
    if (r.treffer) return ok({ art: "wahl", wert: r.treffer.wert, ...(r.treffer.gruppe !== undefined && { gruppe: r.treffer.gruppe }) });
    if (r.mehrdeutig) return nein(`„${wert}“ ist mehrdeutig: ${r.mehrdeutig.map(trefferText).join(", ")} – „gruppe=wert“ schreiben`);
    return nein(`Option „${wert}“ gibt es hier nicht`);
  }

  // „name=wert“: eine Optionsgruppe (Regel 3) hat Vorrang vor einem gleichnamigen Feld (Regel 3b)
  function zuweisung(links: string, rechts: string): Auslegung {
    if (gruppeSuchen(links)) return wahlAus(rechts, links);
    const x = feldSuchen(f, links);
    if (!x) {
      const felder = f.felder.length ? ` und kein Feld „${links}“ (Felder: ${f.felder.map(feldId).join(", ")})` : "";
      return nein(`Optionsgruppe „${links}“ gibt es hier nicht${gruppenListe()}${felder}`);
    }
    const w = feldWertLesen(x, rechts);
    return "fehler" in w ? nein(w.fehler) : feldAus(feldId(x), w.wert);
  }

  // { feld, wert }: wie „feld=wert“ – Texte für Zahlen und Schalter werden wie die Kurzschrift gelesen, 1/0 = an/aus
  function feldJson(schluessel: string, wert: FeldWert): Auslegung {
    const x = feldSuchen(f, schluessel);
    if (!x) return feldAus(schluessel, wert); // der Grund nennt die Felder
    const art = feldArt(x);
    if (typeof wert === "string" && art !== "text" && art !== "datei") {
      const w = feldWertLesen(x, wert.trim());
      return "fehler" in w ? nein(w.fehler) : feldAus(feldId(x), w.wert);
    }
    if (art === "schalter" && (wert === 1 || wert === 0)) return feldAus(feldId(x), wert === 1);
    return feldAus(feldId(x), wert);
  }

  // Für Wörter, die zuerst etwas anderes heißen („fertig“, „x“): gibt es eine gleichnamige Option?
  function optionStattdessen(text: string): Auslegung | null {
    const r = optionSuchen(text, optionen());
    return r.treffer ? ok({ art: "wahl", wert: r.treffer.wert, ...(r.treffer.gruppe !== undefined && { gruppe: r.treffer.gruppe }) }) : null;
  }

  function punktText(t: string): Auslegung {
    const teile = t.slice(1).split("|");
    if (teile.length > 3) return nein("Punkt: höchstens „@x,y,z|objekt|tag“");
    const zs = teile[0].split(",").map((x) => x.trim());
    if (zs.length < 2 || zs.length > 3 || !zs.every((x) => ZAHL.test(x))) return nein(`„${t}“ ist kein Punkt – „@x,y,z“ oder „@x,y“ in mm, Dezimalpunkt, Komma trennt`);
    const p = zs.map(Number);
    const objekt = teile[1]?.trim();
    const tagText = teile[2]?.trim();
    if (teile.length > 1 && !objekt) return nein(`„${t}“: nach „|“ fehlt die Objekt-Id`);
    if (tagText !== undefined && !/^[1-9]\d*$/.test(tagText)) return nein(`„${t}“: der Tag muss eine positive ganze Zahl sein`);
    return punktAus({ punkt: [p[0], p[1], p[2] ?? 0], ...(objekt && { objekt }), ...(tagText !== undefined && { tag: Number(tagText) }) });
  }

  // Alle Teile Zahl oder „_“? Sonst ist es keine Zahleneingabe (vielleicht eine Option)
  function zahlenText(t: string): (number | null)[] | null {
    const teile = t.split(/[\s;]+/).filter(Boolean);
    const werte: (number | null)[] = [];
    for (const x of teile) {
      if (x === "_") werte.push(null);
      else {
        const v = zahlLesen(x);
        if (v === null) return null;
        werte.push(v);
      }
    }
    return werte.length ? werte : null;
  }

  function text(roh: string): Auslegung {
    const t = roh.trim();
    const klein = t.toLowerCase();
    if (FERTIG_WOERTER.has(klein)) {
      if (f.fertigErlaubt) return ok({ art: "fertig" });
      return (t && optionStattdessen(t)) || nimmtNicht("kein „fertig“ (Enter)");
    }
    if (t.startsWith("@")) return punktText(t);
    const z = zitatLesen(t);
    if (z) return "fehler" in z ? nein(z.fehler) : textAus(z.text);
    const gleich = t.indexOf("=");
    if (gleich > 0) return zuweisung(t.slice(0, gleich).trim(), t.slice(gleich + 1).trim());
    if (klein === "x" || klein === "y" || klein === "z") {
      if (f.achsen) return ok({ art: "achse", achse: klein });
      return optionStattdessen(t) ?? nimmtNicht("keine Achse");
    }
    if (zahlen.length) {
      const werte = zahlenText(t);
      if (werte) return werteAus(werte);
    }
    const r = wahlAus(t);
    if (r.ok || f.wahl?.length || f.gruppen?.length) return r;
    return nein(`„${t}“ passt nicht – ${zahlen.length ? "weder Zahl noch Option" : f.felder.length ? "Felder einzeln mit „feld=wert“ setzen" : "hier gibt es keine Optionen"}`);
  }

  if (typeof a === "string") return text(a);
  if (typeof a === "number") return werteAus([a]);
  if ("punkt" in a) return punktAus(a);
  if ("werte" in a) return werteAus(a.werte);
  if ("wahl" in a) return wahlAus(a.wahl, a.gruppe);
  if ("fertig" in a) return f.fertigErlaubt ? ok({ art: "fertig" }) : nimmtNicht("kein „fertig“ (Enter)");
  if ("achse" in a) return f.achsen ? ok({ art: "achse", achse: a.achse }) : nimmtNicht("keine Achse");
  if ("feld" in a) return feldJson(a.feld, a.wert);
  if ("text" in a) return textAus(a.text);
  return nein("Unbekannte Antwortform");
}
