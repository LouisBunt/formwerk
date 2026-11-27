#!/usr/bin/env node
// formwerk-cli – Formwerk vom Terminal aus steuern (und „formwerk-cli mcp“ als MCP-Server für Claude Code/Codex).
// Spricht über den Fern-Client (src/fern/client.ts) mit der laufenden App; Standard: an das sichtbare Fenster
// andocken, läuft keins, wird Formwerk sichtbar gestartet (--start unsichtbar: eigene Instanz ohne Fenster).
// Ausgabe lesbar, mit --json das rohe Ergebnis; Szene, Objekte, Teile und Befehlsergebnisse kommen kurz (Hülle und
// Volumen statt Matrix), mit --voll in der vollen Form. Exit: 0 ok · 1 Fehler der App · 2 Aufruf falsch ·
// 3 keine App erreichbar · 4 Zeitlimit · 130 mit Strg-C abgebrochen.
// Läuft als TypeScript direkt in Node (strip-only) oder als Bündel dist-fern/formwerk-cli.mjs (npm run build:fern),
// auch mit dem Node im Formwerk-Programm (ELECTRON_RUN_AS_NODE=1).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { hilfeText, hilfeUebersicht, THEMEN } from "../src/fern/hilfe.ts";
import { FernFehler, instanzenListen, kurzfassung, type FernClient, type InstanzBild } from "../src/fern/client.ts";
import { FERN_UMGEBUNG, METHODEN, VOREINSTELLUNGEN, type BefehlErgebnis, type Methode, type SkriptAntwort, type StartModus, type TeilFilter, type Teilauswahl } from "../src/fern/protokoll.ts";
import { formwerkVerbinden, programmFinden, repoFinden, startBefehl, startModusAus, type Verbunden } from "../src/fern/starten.ts";

declare const __FORMWERK_VERSION__: string | undefined; // vom Bündel (vite.fern.config.ts) gesetzt

const VERSION = (() => {
  if (typeof __FORMWERK_VERSION__ === "string") return __FORMWERK_VERSION__;
  try {
    const repo = repoFinden();
    if (repo) return (JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8")) as { version: string }).version;
  } catch {}
  return "0.0.0";
})();

const EXIT = { ok: 0, app: 1, aufruf: 2, keineApp: 3, zeitlimit: 4, abgebrochen: 130 } as const;

// ── Argumente ────────────────────────────────────────────────────────────────────────────────────────────

class AufrufFehler extends Error {}

// Schalter mit Wert (--name wert oder --name=wert); alle anderen sind Ja/Nein. --einpassen nimmt nur =ids.
const MIT_WERT = new Set(["aus", "socket", "zeitlimit", "start", "antwort", "auswahl", "teil", "frist", "stand", "arten", "gruppe", "ids", "seit", "max", "ab", "groesse", "ansicht", "position", "ziel", "typ", "z", "radius", "normale", "richtung", "extrem", "toleranz", "winkel", "in", "format", "einheit", "massstab", "achse",
  // B: Objekt, Stapel, Verlauf, Warten, Export
  "name", "farbe", "ausrichten", "an", "bis", "umfang", "feinheit", "warten", "platzierung",
  // D: Abfragen, Messen, Prüfbild, Anzeige, Log
  "kante", "laenge", "flaeche", "achse-richtung", "naechste", "sortieren", "rolle", "art", "projektion", "kacheln", "nur", "ausblenden", "durchsichtig", "hervorheben", "schnitt", "gelenk", "dauer", "zeilen", "filter",
  // 1.1: Kollisionen
  "gegen", "abstand",
  // befehl: --als (Alias), --parameter (JSON) · erzeuger: --objekt
  "als", "parameter", "objekt"]);
const KURZ: Record<string, string> = { j: "json", a: "antwort", h: "hilfe" };

interface Argumente {
  befehl: string;
  pos: string[];
  schalter: Map<string, string[]>;
}

function argumenteLesen(argv: string[]): Argumente {
  const pos: string[] = [];
  const schalter = new Map<string, string[]>();
  const setzen = (name: string, wert: string) => schalter.set(name, [...(schalter.get(name) ?? []), wert]);
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i] as string;
    if (t === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    // Einzelne Buchstaben sind Schalter; „-5“ oder „-2,5“ bleiben Antworten
    const m = /^--([a-z][a-z-]*)(?:=(.*))?$/s.exec(t) ?? (/^-([a-z])$/i.test(t) ? [t, KURZ[t.slice(1)] ?? `?${t}`, undefined] : null);
    if (!m) {
      pos.push(t);
      continue;
    }
    const name = m[1] as string;
    if (name.startsWith("?")) throw new AufrufFehler(`Unbekannter Schalter ${t}`);
    if (m[2] !== undefined) setzen(name, m[2]);
    else if (MIT_WERT.has(name)) {
      const w = argv[++i];
      if (w === undefined) throw new AufrufFehler(`--${name} braucht einen Wert`);
      setzen(name, w);
    } else setzen(name, "");
  }
  return { befehl: pos.shift() ?? "hilfe", pos, schalter };
}

const hat = (a: Argumente, n: string) => a.schalter.has(n);
const wert = (a: Argumente, n: string) => a.schalter.get(n)?.at(-1);
const werte = (a: Argumente, n: string) => a.schalter.get(n) ?? [];

function zahlAus(t: string, was: string): number {
  const n = Number(t.replace(",", "."));
  if (!Number.isFinite(n)) throw new AufrufFehler(`${was}: „${t}“ ist keine Zahl`);
  return n;
}
const ganz = (t: string, was: string) => {
  const n = zahlAus(t, was);
  if (!Number.isInteger(n)) throw new AufrufFehler(`${was}: ganze Zahl erwartet`);
  return n;
};
function vec3(t: string, was: string): [number, number, number] {
  const teile = t.split(/[,; ]+/).filter(Boolean).map((x) => zahlAus(x, was));
  if (teile.length !== 3) throw new AufrufFehler(`${was}: drei Zahlen x,y,z erwartet`);
  return teile as [number, number, number];
}
const liste = (t: string | undefined) => (t ? t.split(",").map((x) => x.trim()).filter(Boolean) : undefined);
// „5“ oder „0:5“
function zahlOderBereich(t: string, was: string): number | [number, number] {
  const m = /^(-?[\d.,]+):(-?[\d.,]+)$/.exec(t);
  return m ? [zahlAus(m[1] as string, was), zahlAus(m[2] as string, was)] : zahlAus(t, was);
}

// JSON-Wert eines Schalters (Abfragen, Hervorheben)
function jsonAus(t: string, was: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    throw new AufrufFehler(`${was}: kein gültiges JSON: ${t}`);
  }
}

// Messziel: JSON · „x,y,z“ (Punkt) · „objekt@x,y,z“ (Punkt auf dem Objekt) · „o1:flaeche:7“ (ein Teil) · Id/Name
function messZielAus(t: string): unknown {
  if (t.trimStart().startsWith("{")) return jsonAus(t, "Messziel");
  if (/^-?[\d.,]+[,; ]-?[\d.,]+[,; ]-?[\d.,]+$/.test(t.trim()) && t.split(/[,; ]+/).length === 3) return { punkt: vec3(t, "Punkt") };
  const at = t.lastIndexOf("@");
  if (at > 0) return { objekt: t.slice(0, at), punkt: vec3(t.slice(at + 1), "Punkt") };
  const m = /^(.+):(kante|k|flaeche|f):(\d+)$/.exec(t);
  if (m) return { objekt: m[1], art: (m[2] as string).startsWith("k") ? "kante" : "flaeche", tag: ganz(m[3] as string, "Tag") };
  return { objekt: t };
}

// Schnitt: „z=5“ (unter behalten) · „z=5:ueber“ · „ebene=E1“
function schnittAus(t: string): unknown {
  const m = /^(x|y|z)=(-?[\d.,]+)(?::(unter|ueber))?$/.exec(t.trim());
  if (m) return { achse: m[1], wert: zahlAus(m[2] as string, "--schnitt"), ...(m[3] ? { behalten: m[3] } : {}) };
  const e = /^ebene=(.+?)(?::(unter|ueber))?$/.exec(t.trim());
  if (e) return { ebene: e[1], ...(e[2] ? { behalten: e[2] } : {}) };
  throw new AufrufFehler("--schnitt z=5 · z=5:ueber · ebene=<Ebene>");
}

// Antwort: JSON-Objekt ({…}) oder Kurzschrift-Text, wie er ist
function antwortAus(t: string): SkriptAntwort {
  if (!t.trimStart().startsWith("{")) return t;
  try {
    return JSON.parse(t) as SkriptAntwort;
  } catch {
    throw new AufrufFehler(`Antwort ist kein gültiges JSON: ${t}`);
  }
}

// „o1:kante:7“ · „o1:k:7,9“ · „o1:f:3“ → Teile
function teileAus(ts: string[]): Teilauswahl[] {
  const r: Teilauswahl[] = [];
  for (const t of ts) {
    const m = /^(.+):(kante|k|flaeche|f):([\d,]+)$/.exec(t);
    if (!m) throw new AufrufFehler(`--teil „${t}“: Form objekt:kante|flaeche:tag[,tag…], z. B. o1:kante:7,9`);
    const art = (m[2] as string).startsWith("k") ? "kante" : "flaeche";
    for (const tag of (m[3] as string).split(",").filter(Boolean)) r.push({ objekt: m[1] as string, art, tag: ganz(tag, "--teil") });
  }
  return r;
}

const istBefehlsId = (t: string) => /^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/.test(t);

// Arbeitsordner des Aufrufers: relative Dateipfade gelten dort. Unter „npm run fern -- …“ läuft der Prozess im
// Paketordner; INIT_CWD nennt dann den Ordner, aus dem npm gerufen wurde. Das gilt nur, wenn der Prozess wirklich im
// Ordner des npm-Pakets läuft (npm_package_json): startet ein anderer npm-Lauf die CLI in einem eigenen Ordner (Tests,
// eigene Skripte), erbt sie dessen npm-Variablen, und dann zählt ihr eigener Arbeitsordner. Ohne npm zählt INIT_CWD
// nie. Derselbe Ordner geht beim Verbinden an die App (relative Pfade von bild, export, import, oeffnen, speichern).
function arbeitsordner(): string {
  const init = process.env.INIT_CWD;
  const paket = process.env.npm_package_json;
  if ((process.env.npm_lifecycle_event || process.env.npm_command) && init && path.isAbsolute(init) && paket && imPaketordner(paket)) {
    try {
      if (fs.statSync(init).isDirectory()) return init;
    } catch {}
  }
  return process.cwd();
}
function imPaketordner(paketJson: string): boolean {
  try {
    return fs.realpathSync(path.dirname(paketJson)) === fs.realpathSync(process.cwd());
  } catch {
    return false;
  }
}

// Eine Eingabedatei (JSON …) lesen: „-“ = Standardeingabe, „~/“ = Home, relativ = im Arbeitsordner des Aufrufers.
// Fehlt sie, nennt die Meldung den aufgelösten Pfad und den Arbeitsordner (statt nur „ENOENT“).
function eingabeLesen(pfad: string, was: string): string {
  if (pfad === "-") return fs.readFileSync(0, "utf8");
  const ordner = arbeitsordner();
  const abs = pfad.startsWith("~/") ? path.join(os.homedir(), pfad.slice(2)) : path.resolve(ordner, pfad);
  try {
    return fs.readFileSync(abs, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new AufrufFehler(`${was}: Datei nicht gefunden: ${abs}${path.isAbsolute(pfad) ? "" : ` (relative Pfade gelten im Arbeitsordner ${ordner})`}`);
    if (code === "EISDIR") throw new AufrufFehler(`${was}: ${abs} ist ein Ordner – eine JSON-Datei angeben`);
    throw new AufrufFehler(`${was}: ${abs} nicht lesbar (${(e as Error).message})`);
  }
}

const sekunden = (t: string, was: string) => Math.round(zahlAus(t, was) * 1000);
const einpassen = (a: Argumente): boolean | string[] | undefined => {
  if (!hat(a, "einpassen")) return undefined;
  const w = wert(a, "einpassen");
  return w ? (liste(w) ?? true) : true;
};

// ── Unterbefehle → Methode + Params ──────────────────────────────────────────────────────────────────────

interface Plan {
  methode: Methode;
  params: Record<string, unknown>;
  start?: StartModus; // Standard des Unterbefehls (status & Co. starten keine App)
}

function zeitstempel(): string {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

function plan(a: Argumente): Plan {
  const p = a.pos;
  const stand = wert(a, "stand") === undefined ? {} : { erwarteterStand: ganz(wert(a, "stand") as string, "--stand") };
  // Kurz (Standard) oder voll (--voll): lesende nehmen detail, ändernde ausgabe
  const detail = hat(a, "voll") ? {} : { detail: "kurz" };
  const ausgabe = hat(a, "voll") ? {} : { ausgabe: "kurz" };
  const seite = { ...(wert(a, "max") ? { max: ganz(wert(a, "max") as string, "--max") } : {}), ...(wert(a, "ab") ? { ab: ganz(wert(a, "ab") as string, "--ab") } : {}) };
  switch (a.befehl) {
    case "status":
      return { methode: "status", params: {}, start: "nie" };
    case "szene":
      // --seit n: nur die Änderungen seit diesem Stand (und wer) · --name Muster (* = beliebig)
      if (wert(a, "seit")) return { methode: "szene.lesen", params: { seit: ganz(wert(a, "seit") as string, "--seit"), ...detail } };
      return { methode: "szene.lesen", params: { ...(p.length ? { ids: p } : {}), ...(wert(a, "arten") ? { arten: liste(wert(a, "arten")) } : {}), ...(wert(a, "name") ? { name: wert(a, "name") } : {}), ...detail, ...seite } };
    case "objekt": {
      if (!p.length) throw new AufrufFehler("objekt <id|name|$alias…> [--name N] [--zeigen|--verstecken] [--sperren|--entsperren] [--farbe #rrggbb|keine] [--gruppe G|keine] [--im-export[=false]] [--ausrichten z=min,x=mitte,y=mitte [--an id]] [--platzierung 16 Zahlen]");
      const params: Record<string, unknown> = { ids: p, ...stand, ...ausgabe };
      if (wert(a, "name")) params.name = wert(a, "name");
      if (hat(a, "zeigen") || hat(a, "verstecken")) params.sichtbar = hat(a, "zeigen");
      if (hat(a, "sperren") || hat(a, "entsperren")) params.gesperrt = hat(a, "sperren");
      if (wert(a, "farbe")) params.farbe = wert(a, "farbe") === "keine" ? null : wert(a, "farbe");
      if (wert(a, "gruppe")) params.gruppe = wert(a, "gruppe") === "keine" ? null : wert(a, "gruppe");
      if (hat(a, "im-export")) params.imExport = wert(a, "im-export") !== "false";
      if (wert(a, "platzierung")) params.platzierung = (wert(a, "platzierung") as string).split(/[,; ]+/).filter(Boolean).map((x) => zahlAus(x, "--platzierung"));
      if (wert(a, "ausrichten")) {
        const aus: Record<string, unknown> = {};
        for (const teil of (wert(a, "ausrichten") as string).split(",")) {
          const [achse, wie] = teil.split("=").map((x) => x.trim());
          if (!achse || !["x", "y", "z"].includes(achse) || !["min", "mitte", "max"].includes(wie ?? "")) throw new AufrufFehler(`--ausrichten „${teil}“: achse=min|mitte|max, z. B. z=min,x=mitte,y=mitte`);
          aus[achse] = wie;
        }
        if (wert(a, "an")) aus.an = wert(a, "an");
        params.ausrichten = aus;
      }
      return { methode: "objekt.aendern", params };
    }
    case "stapel": {
      // stapel <datei.json|-> : {schritte: [...], name?, …} oder nur die Liste der Schritte
      if (p.length !== 1) throw new AufrufFehler("stapel <datei.json|-> [--name N] [--pruefen] [--stoppen] [--einzeln] [--stand n]   (JSON: {schritte: […]} oder [Schritt …])");
      const text = eingabeLesen(p[0] as string, "stapel");
      let roh: unknown;
      try {
        roh = JSON.parse(text);
      } catch (e) {
        throw new AufrufFehler(`stapel: ${p[0]} ist kein lesbares JSON (${(e as Error).message})`);
      }
      const basis = Array.isArray(roh) ? { schritte: roh } : (roh as Record<string, unknown>);
      return {
        methode: "stapel.ausfuehren",
        params: { ...basis, ...(wert(a, "name") ? { name: wert(a, "name") } : {}), ...(hat(a, "pruefen") ? { pruefen: true } : {}), ...(hat(a, "stoppen") ? { beiFehler: "stoppen" } : {}), ...(hat(a, "einzeln") ? { einSchritt: false } : {}), ...(wert(a, "zeitlimit") ? { zeitlimitS: Math.max(1, Math.min(900, Math.round(zahlAus(wert(a, "zeitlimit") as string, "--zeitlimit")))) } : {}), ...stand, ...ausgabe },
      };
    }
    case "rezept": {
      // rezept anlegen <datei.json|->  ·  anlegen --aus <rezept|regal:id> [name=wert …]  ·  lesen [id] [--voll]  ·  setzen <teil|rezept> name=wert …
      // aendern <rezept> <datei.json|->  ·  loeschen <rezept>  ·  ablegen <rezept> [--ueberschreiben]  ·  regal  ·  aufnehmen <name> [name=wert …]  ·  beenden [$alias …] [--verwerfen]
      const aktion = p[0];
      const wege = ["anlegen", "lesen", "setzen", "aendern", "loeschen", "ablegen", "regal", "aufnehmen", "beenden"];
      if (!aktion || !wege.includes(aktion as string)) throw new AufrufFehler(`rezept <${wege.join("|")}> …   (formwerk-cli hilfe)`);
      const rest = p.slice(1) as string[];
      const jsonDatei = (pfad: string | undefined): Record<string, unknown> => {
        if (!pfad) throw new AufrufFehler(`rezept ${aktion}: eine JSON-Datei (oder -) angeben`);
        const text = eingabeLesen(pfad, `rezept ${aktion}`);
        try {
          return JSON.parse(text) as Record<string, unknown>;
        } catch (e) {
          throw new AufrufFehler(`rezept ${aktion}: ${pfad} ist kein lesbares JSON (${(e as Error).message})`);
        }
      };
      // name=wert … (Zahlen; ${ausdruck} bleibt Text)
      const werte = (liste: string[]) =>
        Object.fromEntries(
          liste.map((t) => {
            const i = t.indexOf("=");
            if (i < 1) throw new AufrufFehler(`„${t}“: name=wert erwartet`);
            const v = t.slice(i + 1).replace(",", ".");
            return [t.slice(0, i), Number.isFinite(Number(v)) && v.trim() !== "" ? Number(v) : t.slice(i + 1)];
          }),
        );
      const pruefen = hat(a, "pruefen") ? { pruefen: true } : {};
      switch (aktion) {
        case "anlegen":
          if (wert(a, "aus")) return { methode: "rezept.anlegen", params: { aus: wert(a, "aus"), ...(rest.length ? { parameter: werte(rest) } : {}), ...pruefen, ...ausgabe, ...stand } };
          return { methode: "rezept.anlegen", params: { ...jsonDatei(rest[0]), ...pruefen, ...ausgabe, ...stand } };
        case "lesen":
          return { methode: "rezept.lesen", params: { ...(rest[0] ? { id: rest[0] } : {}), ...(hat(a, "voll") ? { detail: "voll" } : {}) } };
        case "setzen":
          if (!rest[0] || rest.length < 2) throw new AufrufFehler("rezept setzen <teil|rezept> name=wert …");
          return { methode: "rezept.setzen", params: { id: rest[0], parameter: werte(rest.slice(1)), ...pruefen, ...ausgabe, ...stand } };
        case "aendern":
          if (!rest[0]) throw new AufrufFehler("rezept aendern <rezept> <datei.json|->   (JSON: schritte?, parameter?, ergebnis?, name?)");
          return { methode: "rezept.aendern", params: { id: rest[0], ...jsonDatei(rest[1]), ...pruefen, ...ausgabe, ...stand } };
        case "loeschen":
          if (!rest[0]) throw new AufrufFehler("rezept loeschen <rezept>");
          return { methode: "rezept.loeschen", params: { id: rest[0], ...stand } };
        case "ablegen":
          if (!rest[0]) throw new AufrufFehler("rezept ablegen <rezept> [--ueberschreiben]");
          return { methode: "rezept.ablegen", params: { id: rest[0], ...(hat(a, "ueberschreiben") ? { ueberschreiben: true } : {}) } };
        case "regal":
          return { methode: "rezept.regal", params: {} };
        case "aufnehmen":
          if (!rest[0]) throw new AufrufFehler("rezept aufnehmen <name> [name=wert …]   (die Parameter mit Startwert; danach befehl/stapel/objekt/erzeuger, am Ende rezept beenden)");
          return { methode: "rezept.aufnehmen", params: { name: rest[0], ...(rest.length > 1 ? { parameter: werte(rest.slice(1)) } : {}) } };
        default:
          return { methode: "rezept.beenden", params: { ...(rest.length ? { ergebnis: rest } : {}), ...(hat(a, "verwerfen") ? { verwerfen: true } : {}), ...ausgabe } };
      }
    }
    case "warten":
      // Ereignisse seit (ohne: ab jetzt) – stand, befehl, meldung, projekt; höchstens --max s (≤ 60)
      return { methode: "ereignisse.warten", params: { ...(wert(a, "seit") ? { seit: ganz(wert(a, "seit") as string, "--seit") } : {}), ...(wert(a, "arten") ? { arten: liste(wert(a, "arten")) } : {}), maxMs: Math.round(Math.min(60, zahlAus(wert(a, "max") ?? "30", "--max")) * 1000) }, start: "nie" };
    case "info": {
      if (!p.length || p.length > 20) throw new AufrufFehler("info <id|name> [weitere …] [--flaechen] [--kanten] [--lokal] [--fangpunkte] [--parameter] [--schema] [--voll]");
      return {
        methode: "objekt.info",
        params: { ...(p.length === 1 ? { id: p[0] } : { ids: p }), ...(hat(a, "schema") ? { schema: true } : {}), ...(hat(a, "lokal") ? { koordinaten: "lokal" } : {}), ...(hat(a, "flaechen") ? { flaechen: true } : {}), ...(hat(a, "kanten") ? { kanten: true } : {}), ...(hat(a, "fangpunkte") ? { fangpunkte: true } : {}), ...(hat(a, "parameter") && !hat(a, "voll") ? { parameter: true } : {}), ...detail },
      };
    }
    case "teile": {
      if (hat(a, "auswaehlen") || hat(a, "hinzu")) throw new AufrufFehler("teile wählt nicht mehr aus (Fern-Protokoll 2) – auswählen mit „auswahl --teil o1:kante:7,9“ bzw. „befehl … --teil …“");
      if (p.length !== 2 || !["flaeche", "kante"].includes(p[1] as string)) throw new AufrufFehler("teile <id|name> flaeche|kante [--typ …] [--z 5|0:5] [--radius r] [--normale x,y,z] [--richtung x,y,z] [--extrem oben] [--kante konvex|konkav|glatt] [--loch[=false]] [--laenge l|a:b] [--flaeche f|a:b] [--achse-richtung x,y,z] [--naechste x,y,z] [--sortieren z|flaeche|laenge|abstand] [--rolle r] [--filter JSON] [--max n] [--ab n] [--voll]");
      const f: Record<string, unknown> = {};
      if (wert(a, "typ")) f.typ = wert(a, "typ");
      if (wert(a, "z")) f.z = zahlOderBereich(wert(a, "z") as string, "--z");
      if (wert(a, "radius")) f.radius = zahlOderBereich(wert(a, "radius") as string, "--radius");
      if (wert(a, "normale")) f.normale = vec3(wert(a, "normale") as string, "--normale");
      if (wert(a, "richtung")) f.richtung = vec3(wert(a, "richtung") as string, "--richtung");
      if (wert(a, "extrem")) f.extrem = wert(a, "extrem");
      if (wert(a, "toleranz")) f.toleranz = zahlAus(wert(a, "toleranz") as string, "--toleranz");
      if (wert(a, "winkel")) f.winkelToleranz = zahlAus(wert(a, "winkel") as string, "--winkel");
      if (wert(a, "in")) {
        const [min, max] = (wert(a, "in") as string).split(":");
        if (!min || !max) throw new AufrufFehler("--in x,y,z:x,y,z");
        f.in = { min: vec3(min, "--in"), max: vec3(max, "--in") };
      }
      // Teilfilter: Knick, Loch, Länge, Fläche, Achse, nächstes Teil, Sortierung, Rolle; --filter nimmt JSON (nicht, oder, angrenzend …)
      if (wert(a, "kante")) f.kante = wert(a, "kante");
      if (hat(a, "loch")) f.loch = wert(a, "loch") !== "false";
      if (wert(a, "laenge")) f.laenge = zahlOderBereich(wert(a, "laenge") as string, "--laenge");
      if (wert(a, "flaeche")) f.flaeche = zahlOderBereich(wert(a, "flaeche") as string, "--flaeche");
      if (wert(a, "achse-richtung")) f.achse = vec3(wert(a, "achse-richtung") as string, "--achse-richtung");
      if (wert(a, "naechste")) f.naechsteZu = vec3(wert(a, "naechste") as string, "--naechste");
      if (wert(a, "sortieren")) f.sortieren = wert(a, "sortieren");
      if (wert(a, "rolle")) f.rolle = liste(wert(a, "rolle"));
      if (wert(a, "filter")) Object.assign(f, jsonAus(wert(a, "filter") as string, "--filter"));
      return {
        methode: "teile.suchen",
        params: {
          objekt: p[0],
          art: p[1],
          ...(Object.keys(f).length ? { filter: f as TeilFilter } : {}),
          ...seite,
          ...detail,
        },
      };
    }
    case "auswahl": {
      const teile = teileAus(werte(a, "teil"));
      const modus = hat(a, "leeren") ? "leeren" : hat(a, "hinzu") ? "hinzu" : hat(a, "weg") ? "weg" : undefined;
      if (!modus && !p.length && !teile.length) throw new AufrufFehler("auswahl [ids…] [--teil o1:kante:7,9] [--hinzu|--weg|--leeren]");
      return { methode: "auswahl.setzen", params: { ...(p.length ? { objekte: p } : {}), ...(teile.length ? { teile } : {}), ...(modus ? { modus } : {}), ...stand } };
    }
    case "befehle": {
      // Wörter, die alle wie Befehls-Ids aussehen (koerper.quader koerper.zylinder), sind Ids – sonst Suchtext
      const idsWoerter = p.length > 0 && p.every(istBefehlsId) ? p : undefined;
      const ids = [...(liste(wert(a, "ids")) ?? []), ...(idsWoerter ?? [])];
      const gruppe = wert(a, "gruppe");
      const suche = idsWoerter ? undefined : p.join(" ");
      if (hat(a, "schema") && !ids.length && !suche && !gruppe) throw new AufrufFehler("befehle --schema braucht --ids a,b, einen Suchtext oder --gruppe (sonst wären es alle Befehle) – z. B. befehle --ids koerper.zylinder --schema");
      return {
        methode: "befehle.liste",
        params: {
          ...(suche ? { suche } : {}),
          ...(gruppe ? { gruppe } : {}),
          ...(ids.length ? { ids } : {}),
          ...(hat(a, "nur-fern") ? { nurFern: true } : {}),
          ...(hat(a, "ohne-skript") ? { skript: false } : {}),
          // ohne Suche nur Ids je Gruppe, mit Suche Id/Name/Zweck, --ablauf mit Ablauf und Beispiel, --schema die Felder
          // von „parameter“ (Kurztext; mit --json das JSON-Schema), --voll alles
          ...(hat(a, "voll") && !hat(a, "schema") ? {} : { detail: hat(a, "schema") ? "schema" : hat(a, "ablauf") ? "hilfe" : suche || ids.length || gruppe ? "liste" : "ids" }),
          ...(wert(a, "max") ? { max: ganz(wert(a, "max") as string, "--max") } : {}),
        },
      };
    }
    case "befehl": {
      const [id, ...rest] = p;
      if (!id) throw new AufrufFehler("befehl <id> [antwort…] [--antwort A]… [--parameter JSON] [--name N] [--als $alias] [--auswahl ids] [--teil o1:kante:7] [--offen [--frist s]] [--abbrechen-laufend]   ·   befehl <id> --ablauf|--schema: nachschlagen statt ausführen");
      const antworten = [...rest, ...werte(a, "antwort")].map(antwortAus);
      // befehl <id> --ablauf | --schema: nur nachschlagen (wie befehle --ids <id> …), nichts wird ausgeführt
      if (hat(a, "ablauf") || hat(a, "schema")) {
        if (antworten.length || hat(a, "parameter")) throw new AufrufFehler(`befehl <id> --${hat(a, "schema") ? "schema" : "ablauf"} schlägt nur nach – Antworten bzw. --parameter weglassen (oder ohne --${hat(a, "schema") ? "schema" : "ablauf"} ausführen)`);
        return { methode: "befehle.liste", params: { ids: [id], detail: hat(a, "schema") ? "schema" : "hilfe" } };
      }
      const objekte = liste(wert(a, "auswahl"));
      const teile = teileAus(werte(a, "teil"));
      let parameter: unknown;
      if (wert(a, "parameter") !== undefined) {
        if (antworten.length) throw new AufrufFehler("befehl: --parameter oder Antworten, nicht beides");
        parameter = jsonAus(wert(a, "parameter") as string, "--parameter");
        if (typeof parameter !== "object" || parameter === null || Array.isArray(parameter)) throw new AufrufFehler("--parameter: ein JSON-Objekt erwartet, z. B. '{\"mitte\":[0,0,0],\"radius\":5}' (Felder: befehle --ids " + id + " --schema)");
      }
      const alias = wert(a, "als");
      if (alias !== undefined && !/^\$[A-Za-z][A-Za-z0-9_-]*$/.test(alias)) throw new AufrufFehler("--als: Alias wie $halter (mit $, beginnt mit einem Buchstaben)");
      return {
        methode: "befehl.ausfuehren",
        params: {
          id,
          ...(parameter !== undefined ? { parameter } : {}),
          ...(wert(a, "name") ? { name: wert(a, "name") } : {}),
          ...(alias ? { als: alias } : {}),
          ...(antworten.length ? { antworten } : {}),
          ...(objekte || teile.length ? { auswahl: { ...(objekte ? { objekte } : {}), ...(teile.length ? { teile } : {}) } } : {}),
          ...befehlsFrist(a, "befehl.ausfuehren"),
          ...(hat(a, "offen") ? { offenLassen: true } : {}),
          ...(wert(a, "frist") ? { fristMs: sekunden(wert(a, "frist") as string, "--frist") } : {}),
          ...(hat(a, "abbrechen-laufend") ? { laufendenAbbrechen: true } : {}),
          ...(hat(a, "pruefen") ? { pruefen: true } : {}),
          ...(wert(a, "warten") ? { warteBisFrei: Math.min(60, zahlAus(wert(a, "warten") as string, "--warten")) } : {}),
          ...stand,
          ...ausgabe,
        },
      };
    }
    case "erzeuger": {
      // Parameter der Erzeuger als Kurztext: erzeuger [art] · erzeuger --objekt <id|name> (mit --json das JSON-Schema)
      if (p.length > 1) throw new AufrufFehler("erzeuger [art] [--objekt id|name]   (ohne Angaben: alle Erzeuger; Werte setzen: stapel mit {erzeuger: …} bzw. {setzen: …})");
      if (p.length && wert(a, "objekt")) throw new AufrufFehler("erzeuger: eine Art oder --objekt, nicht beides");
      return { methode: "erzeuger.schema", params: { ...(p[0] ? { art: p[0] } : {}), ...(wert(a, "objekt") ? { id: wert(a, "objekt") } : {}) } };
    }
    case "antworten":
      // Ein offener Fernbefehl gehört der Verbindung, die ihn gestartet hat, und endet mit ihr – jeder CLI-Aufruf
      // ist eine eigene Verbindung. Darum gibt es das nur innerhalb von „befehl … --offen“ (bzw. im MCP-Server).
      throw new AufrufFehler("antworten geht nicht als eigener Aufruf: ein offener Befehl endet mit seiner Verbindung. Stattdessen „formwerk-cli befehl <id> … --offen“ und die weiteren Antworten zeilenweise eingeben");
    case "anforderung":
      return { methode: "befehl.anforderung", params: {}, start: "nie" };
    case "abbrechen":
      return { methode: "befehl.abbrechen", params: {}, start: "nie" };
    case "undo":
    case "rueckgaengig":
    case "redo":
    case "wiederholen": {
      const schritte = p[0] === undefined ? {} : { schritte: ganz(p[0], "Schritte") };
      // --bis: Stand eines Eintrags (verlauf liste) oder eine Marke
      const bis = wert(a, "bis") === undefined ? {} : { bis: /^\d+$/.test(wert(a, "bis") as string) ? Number(wert(a, "bis")) : wert(a, "bis") };
      return { methode: a.befehl === "undo" || a.befehl === "rueckgaengig" ? "verlauf.rueckgaengig" : "verlauf.wiederholen", params: { ...schritte, ...bis, ...stand } };
    }
    case "verlauf":
      if (p[0] === "liste") return { methode: "verlauf.liste", params: seite };
      if (p[0] === "marke") return { methode: "verlauf.marke", params: p[1] ? { name: p[1] } : {} };
      if (p[0] === "zurueck") {
        if (!p[1]) throw new AufrufFehler("verlauf zurueck <marke> [--auch-nutzer]");
        return { methode: "verlauf.zuruecksetzen", params: { marke: p[1], ...(hat(a, "auch-nutzer") ? { auchNutzer: true } : {}) } };
      }
      if (p[0] !== undefined) throw new AufrufFehler("verlauf [liste [--max n] [--ab n] | marke [name] | zurueck <marke> [--auch-nutzer]]");
      return { methode: "verlauf.lesen", params: {} };
    case "neu":
      return { methode: "projekt.neu", params: hat(a, "verwerfen") ? { verwerfen: true } : {} };
    case "oeffnen":
      if (p.length !== 1) throw new AufrufFehler("oeffnen <pfad.3mf> [--verwerfen]");
      return { methode: "projekt.oeffnen", params: { pfad: p[0], ...(hat(a, "verwerfen") ? { verwerfen: true } : {}) } };
    case "einfuegen":
      if (p.length !== 1) throw new AufrufFehler("einfuegen <pfad.3mf> [--stand n]");
      return { methode: "projekt.einfuegen", params: { pfad: p[0], ...stand, ...ausgabe } };
    case "zuletzt":
      return { methode: "projekt.zuletzt", params: wert(a, "max") ? { max: ganz(wert(a, "max") as string, "--max") } : {}, start: "nie" };
    case "wiederherstellen":
      return { methode: "projekt.wiederherstellen", params: hat(a, "verwerfen") ? { verwerfen: true } : {} };
    case "import":
    case "importieren": {
      if (p.length !== 1) throw new AufrufFehler("import <pfad> [--einheit datei|mm|cm|m|zoll] [--massstab n] [--achse z|y] [--aufs-bett[=true|false]] [--stand n]");
      const params: Record<string, unknown> = { pfad: p[0], ...stand, ...ausgabe };
      if (hat(a, "einheit")) params.einheit = wert(a, "einheit");
      if (hat(a, "massstab")) params.massstab = zahlAus(wert(a, "massstab") as string, "--massstab");
      if (hat(a, "achse")) params.achse = wert(a, "achse");
      if (hat(a, "aufs-bett")) {
        const w = wert(a, "aufs-bett");
        if (w !== "" && w !== "true" && w !== "false") throw new AufrufFehler("--aufs-bett[=true|false]");
        params.aufsBett = w !== "false";
      }
      return { methode: "datei.importieren", params };
    }
    case "speichern":
      return { methode: "projekt.speichern", params: { ...(p[0] ? { pfad: p[0] } : {}), ...(hat(a, "ueberschreiben") ? { ueberschreiben: true } : {}) } };
    case "export": {
      // export <format> <pfad> · export <pfad> (Format aus der Endung); ohne Endung hängt das Format sie an
      let [format, pfad] = p.length >= 2 ? [p[0], p[1]] : [wert(a, "format"), p[0]];
      if (!pfad) throw new AufrufFehler("export [3mf|stl|obj|ply|amf|glb|gltf|step|iges|brep|svg|dxf] <pfad> [--ids a,b | --umfang auswahl|sichtbar|alle] [--flach] [--je-objekt] [--feinheit normal|fein|sehr-fein] [--ueberschreiben]");
      if (hat(a, "druckstellung") || hat(a, "weltlage")) throw new AufrufFehler("--druckstellung/--weltlage heißen jetzt --flach (flach legen) bzw. ohne Schalter (Lage wie in der Szene)");
      if (format && !["3mf", "stl", "obj", "ply", "amf", "glb", "gltf", "step", "iges", "brep", "svg", "dxf"].includes(format)) throw new AufrufFehler(`Format „${format}“ – erlaubt: 3mf, stl, obj, ply, amf, glb, gltf, step, iges, brep, svg, dxf`);
      if (format && !path.extname(pfad)) pfad = `${pfad}.${format}`;
      const feinheit = wert(a, "feinheit")?.replace("-", " ");
      if (feinheit !== undefined && !["normal", "fein", "sehr fein"].includes(feinheit)) throw new AufrufFehler("--feinheit normal|fein|sehr-fein");
      return {
        methode: "export.datei",
        params: { pfad, ...(format ? { format } : {}), ...(wert(a, "ids") ? { ids: liste(wert(a, "ids")) } : {}), ...(wert(a, "umfang") ? { umfang: wert(a, "umfang") } : {}), ...(hat(a, "flach") ? { flach: true } : {}), ...(hat(a, "je-objekt") ? { jeObjekt: true } : {}), ...(feinheit ? { feinheit } : {}), ...(hat(a, "ueberschreiben") ? { ueberschreiben: true } : {}) },
      };
    }
    case "bild": {
      const pfad = p[0] ?? `formwerk-${zeitstempel()}.png`;
      const params: Record<string, unknown> = { pfad };
      const g = wert(a, "groesse");
      if (g) {
        const m = /^(\d+)[x×](\d+)$/.exec(g);
        if (!m) throw new AufrufFehler("--groesse BREITExHOEHE, z. B. 1280x800");
        params.breite = Number(m[1]);
        params.hoehe = Number(m[2]);
      }
      if (hat(a, "fenster")) params.quelle = "fenster";
      if (wert(a, "ansicht")) params.ansicht = wert(a, "ansicht");
      if (einpassen(a) !== undefined) params.einpassen = einpassen(a);
      if (hat(a, "ohne-bett")) params.bett = false;
      if (hat(a, "wuerfel")) params.wuerfel = true;
      if (hat(a, "ueberschreiben")) params.ueberschreiben = true;
      // Prüfbild
      if (wert(a, "projektion")) params.projektion = wert(a, "projektion");
      if (wert(a, "kacheln")) params.kacheln = (liste(wert(a, "kacheln")) ?? []).map((v) => ({ ansicht: v }));
      for (const k of ["nur", "ausblenden", "durchsichtig"] as const) if (wert(a, k)) params[k] = liste(wert(a, k));
      if (wert(a, "hervorheben")) params.hervorheben = jsonAus(wert(a, "hervorheben") as string, "--hervorheben");
      if (wert(a, "schnitt")) params.schnitt = schnittAus(wert(a, "schnitt") as string);
      if (wert(a, "gelenk")) {
        const [satz, w] = (wert(a, "gelenk") as string).split("@");
        if (!satz || w === undefined) throw new AufrufFehler("--gelenk <scharnierteil>@<winkel>, z. B. Klappe@90");
        params.gelenk = { satz, winkel: zahlAus(w, "--gelenk") };
      }
      for (const [schalter, k] of [["masse", "masse"], ["lineal", "lineal"], ["gitter", "gitter"], ["beschriftung", "beschriftung"], ["auswahl-zeigen", "auswahlZeigen"]] as const) if (hat(a, schalter)) params[k] = true;
      return { methode: "ansicht.bild", params };
    }
    case "ansicht":
    case "kamera": {
      const params: Record<string, unknown> = {};
      if (p[0]) {
        if (!(VOREINSTELLUNGEN as readonly string[]).includes(p[0])) throw new AufrufFehler(`Ansicht „${p[0]}“ – erlaubt: ${VOREINSTELLUNGEN.join(", ")}`);
        params.ansicht = p[0];
      }
      if (wert(a, "position")) params.position = vec3(wert(a, "position") as string, "--position");
      if (wert(a, "ziel")) params.ziel = vec3(wert(a, "ziel") as string, "--ziel");
      if (einpassen(a) !== undefined) params.einpassen = einpassen(a);
      if (hat(a, "weich")) params.uebergang = true;
      return { methode: "ansicht.kamera", params };
    }
    case "messen": {
      // messen <a> [<b>] [--art wand|abstand|winkel|ueberlappung] – Ziel: Id/Name, x,y,z, objekt@x,y,z, o1:flaeche:7 oder JSON
      if (p.length < 1 || p.length > 2) throw new AufrufFehler("messen <a> [<b>] [--art auto|abstand|winkel|wand|ueberlappung]   Ziel: Id/Name · x,y,z · objekt@x,y,z · objekt:flaeche|kante:tag · JSON wie {\"objekt\":\"Platte\",\"art\":\"flaeche\",\"filter\":{\"loch\":true}}");
      return { methode: "messen", params: { a: messZielAus(p[0] as string), ...(p[1] !== undefined ? { b: messZielAus(p[1]) } : {}), ...(wert(a, "art") ? { art: wert(a, "art") } : {}), ...detail } };
    }
    case "kollisionen": {
      // kollisionen [a…] [--gegen b,c | --gegen-rest] [--abstand mm] [--toleranz mm] [--netz] [--gruppen-auslassen]
      // [--gesperrte-pruefen] [--ausgeblendete] [--max n] [--text] – ohne a alles gegen alles, a allein untereinander
      // (ein einzelnes Teil gegen den Rest)
      const params: Record<string, unknown> = { ...detail };
      if (p.length) params.a = p;
      if (hat(a, "gegen-rest")) params.b = "rest";
      else if (wert(a, "gegen")) params.b = liste(wert(a, "gegen") as string);
      if (params.b !== undefined && !p.length) throw new AufrufFehler("kollisionen <a…> --gegen b,c | --gegen-rest – B nur zusammen mit A");
      if (wert(a, "abstand")) params.mindestabstand = zahlAus(wert(a, "abstand") as string, "--abstand");
      if (wert(a, "toleranz")) params.toleranz = zahlAus(wert(a, "toleranz") as string, "--toleranz");
      if (hat(a, "netz")) params.exakt = false;
      if (hat(a, "gruppen-auslassen")) params.gruppenAuslassen = true;
      if (hat(a, "gesperrte-pruefen")) params.gesperrteAuslassen = false;
      if (hat(a, "ausgeblendete")) params.ausgeblendete = true;
      if (wert(a, "max")) params.max = ganz(wert(a, "max") as string, "--max");
      if (hat(a, "text")) params.text = true;
      return { methode: "kollisionen.pruefen", params };
    }
    case "anzeige": {
      // Ansicht im Fenster: --ortho/--perspektive, --raster[=false], --hervorheben JSON [--dauer s]
      const params: Record<string, unknown> = {};
      if (hat(a, "ortho") || hat(a, "perspektive")) params.projektion = hat(a, "ortho") ? "ortho" : "perspektive";
      if (hat(a, "raster")) params.raster = wert(a, "raster") !== "false";
      if (hat(a, "lineal")) params.lineal = wert(a, "lineal") !== "false";
      if (hat(a, "masse")) params.masse = wert(a, "masse") !== "false";
      if (wert(a, "hervorheben")) params.hervorheben = jsonAus(wert(a, "hervorheben") as string, "--hervorheben");
      if (wert(a, "dauer")) params.dauerS = zahlAus(wert(a, "dauer") as string, "--dauer");
      if (!Object.keys(params).length) throw new AufrufFehler("anzeige [--ortho|--perspektive] [--raster[=false]] [--lineal] [--masse] [--hervorheben JSON [--dauer s]]");
      return { methode: "ansicht.anzeige", params };
    }
    case "live": {
      // Live-Modus: Zustand lesen · --auftrag "Titel" · --fertig · --tempo lernen|normal|schnell|sofort · --zeiger[=false] · --kamera-folgt[=false] · --freigeben
      const pos = a.pos[0];
      const setzen: Record<string, unknown> = {};
      if (wert(a, "tempo")) setzen.tempo = wert(a, "tempo");
      if (hat(a, "zeiger")) setzen.zeiger = wert(a, "zeiger") !== "false";
      if (hat(a, "kamera-folgt")) setzen.kameraFolgen = wert(a, "kamera-folgt") !== "false";
      if (hat(a, "freigeben") || pos === "freigeben") return { methode: "live.freigeben", params: {} };
      if (wert(a, "auftrag") || pos === "auftrag") return { methode: "live.auftrag", params: { titel: (wert(a, "auftrag") as string | undefined) ?? a.pos.slice(1).join(" ") } };
      if (hat(a, "fertig") || pos === "fertig") return { methode: "live.auftrag", params: { fertig: true } };
      if (Object.keys(setzen).length) return { methode: "live.setzen", params: setzen };
      return { methode: "live.lesen", params: {}, start: "nie" };
    }
    case "log":
      return { methode: "protokoll.lesen", params: { ...(wert(a, "zeilen") ? { zeilen: ganz(wert(a, "zeilen") as string, "--zeilen") } : {}), ...(wert(a, "filter") ? { filter: wert(a, "filter") } : {}) }, start: "nie" };
    case "check":
    case "druck":
      throw new AufrufFehler("Den Druck-Check gibt es nicht mehr – Formwerk ist druckerfrei, das prüft der Slicer (dicht/gültig zeigt „info <id>“)");
    case "meldungen":
      if (hat(a, "log")) return { methode: "protokoll.lesen", params: { ...(wert(a, "zeilen") ? { zeilen: ganz(wert(a, "zeilen") as string, "--zeilen") } : {}), ...(wert(a, "filter") ? { filter: wert(a, "filter") } : {}) }, start: "nie" };
      return { methode: "meldungen.lesen", params: { ...(wert(a, "seit") ? { seit: ganz(wert(a, "seit") as string, "--seit") } : {}), ...(wert(a, "max") ? { max: ganz(wert(a, "max") as string, "--max") } : {}), ...(wert(a, "filter") ? { filter: wert(a, "filter") } : {}) } };
  }
  throw new AufrufFehler(`Unbekannter Befehl „${a.befehl}“ – formwerk-cli hilfe`);
}

// --zeitlimit bei Befehlen: Frist in der Oberfläche (sauberer Abbruch ohne Änderung), der Transport bekommt sie
// samt Puffer automatisch (client.aufruf)
function befehlsFrist(a: Argumente, m: "befehl.ausfuehren" | "befehl.antworten"): { zeitlimitMs?: number } {
  const t = wert(a, "zeitlimit");
  if (t === undefined) return {};
  const ms = sekunden(t, "--zeitlimit");
  return { zeitlimitMs: Math.max(1000, Math.min(ms, METHODEN[m].maxZeitlimitMs - 5000)) };
}

// ── Ausführen ────────────────────────────────────────────────────────────────────────────────────────────

const HILFE = `formwerk-cli ${VERSION} – Formwerk vom Terminal steuern

Aufruf: formwerk-cli [--json] [--voll] [--socket PFAD] [--start andocken|unsichtbar|nie] [--zeitlimit S] <befehl> …
        (--voll: volle Form statt kurz – Platzierung, Erzeuger-Parameter, alle Felder)

  status                          Zustand der App (startet nichts)
  liste                           laufende Instanzen (sichtbar und unsichtbar) mit Socket
  starten [--unsichtbar]          andocken bzw. sichtbar starten · --unsichtbar: eigene Instanz ohne Fenster,
                                  läuft bis Strg-C (andere Terminals: FORMWERK_FERN_SOCKET=<socket> …) · --trocken
  szene [ids|namen…] [--arten a,b] [--name Muster*] [--max n] [--ab n]   Objekte mit Hülle und Volumen, Stand
  szene --seit n                  nur was sich seit Stand n geändert hat – und wer (Nutzer oder Fern)
  info <id|name> [weitere …] [--flaechen] [--kanten] [--lokal] [--fangpunkte] [--parameter] [--schema]
  teile <id|name> flaeche|kante [--typ kreis] [--z 5|0:5] [--radius 1.6] [--normale 0,0,1] [--richtung 1,0,0]
        [--extrem oben] [--in x,y,z:x,y,z] [--toleranz t] [--winkel w] [--max n] [--ab n]   (wählt nicht aus)
        [--kante konvex|konkav|glatt] [--loch] [--laenge l|a:b] [--flaeche f|a:b] [--naechste x,y,z] [--rolle r]
        [--sortieren z|flaeche|laenge|abstand] [--filter '{"nicht":{"typ":"kreis"}}']
  messen <a> [<b>] [--art wand|abstand|winkel|ueberlappung]   Ø, Abstand, Mitte–Mitte, Winkel, Wand, Kollision
                                  Ziel: Id/Name · x,y,z · objekt@x,y,z · o1:flaeche:7 · JSON-Teilbezug
  kollisionen [a…] [--gegen b,c|--gegen-rest] [--abstand mm] [--toleranz mm] [--netz] [--max n] [--text]
        [--gruppen-auslassen] [--gesperrte-pruefen] [--ausgeblendete]   Kollisionen/zu nah der Szene (ohne a: alle,
                                  ein a: gegen den Rest)
  auswahl [ids…] [--teil o1:kante:7,9] [--hinzu|--weg|--leeren]
  befehle [suche|id…] [--gruppe g] [--ids a,b] [--ablauf] [--schema] [--nur-fern]   ohne Suche: Ids je Gruppe
        --ablauf: Fragen, Beispiel, parameter-Felder · --schema: nur die Felder von „parameter“ als Text
        (Typ, Pflicht/Vorgabe, Grenzen; mit --json das JSON-Schema) · Suche kennt „vereinigen“, „bohren“ …
  erzeuger [art] [--objekt id|name]   Parameter der Erzeuger (Quader, Gehäuse …) als Text: Typ, Vorgabe, Grenzen
  befehl <id> --ablauf|--schema   nachschlagen statt ausführen (wie befehle --ids <id> …)
  befehl <id> [antwort…] [-a antwort]… [--parameter JSON] [--name N] [--als $alias] [--auswahl ids] [--teil …]
        [--abbrechen-laufend]
        [--offen [--frist s]]     offen lassen: weitere Antworten zeilenweise (Terminal oder Pipe), leere Zeile
                                  oder Strg-D bricht ab (nichts geändert) · --frist: Wartezeit je Antwort
        [--pruefen]               Probelauf: rechnen, berichten, zurücksetzen · [--warten s] auf den Befehl im Fenster warten
  anforderung · abbrechen         offene Frage lesen · offenen Fernbefehl abbrechen
  stapel <datei.json|->           viele Schritte als EIN Verlaufsschritt ({schritte: […]}; Fehler → alles zurück)
       [--name N] [--pruefen] [--stoppen] [--einzeln] [--zeitlimit s]
  rezept anlegen <datei.json|-> [--pruefen] · anlegen --aus <rezept|regal:id> [name=wert …] · lesen [id] [--voll]
       setzen <teil|rezept> name=wert … · aendern <rezept> <datei.json|-> · loeschen <rezept>
       ablegen <rezept> [--ueberschreiben] · regal · aufnehmen <name> [name=wert …] · beenden [$alias …] [--verwerfen]
                                  parametrische Teile: Stapel mit benannten Maßen (Regal im Nutzerordner)
  objekt <id|name…> [--name N] [--zeigen|--verstecken] [--sperren|--entsperren] [--farbe #rrggbb|keine]
       [--gruppe G|keine] [--im-export[=false]] [--ausrichten z=min,x=mitte,y=mitte [--an id]] [--platzierung …]
  undo [n] · redo [n] [--bis stand|marke] · verlauf [liste [--max n] [--ab n] | marke [name] | zurueck <marke>]
                                  (--stand n: nur wenn sich seitdem nichts geändert hat)
  warten [--seit n] [--arten stand,befehl,meldung,projekt] [--max s]   bis etwas geschieht (≤ 60 s)
  neu [--verwerfen] · oeffnen <pfad.3mf> [--verwerfen] · speichern [pfad.3mf] [--ueberschreiben]
  einfuegen <pfad.3mf> · zuletzt [--max n] · wiederherstellen [--verwerfen]
  export [3mf|stl|obj|ply|amf|glb|gltf|step|iges|brep|svg|dxf] <pfad> [--ids a,b | --umfang auswahl|sichtbar|alle]
       [--flach] [--je-objekt] [--feinheit normal|fein|sehr-fein] [--ueberschreiben]
  import <pfad>                   Datei einlesen (STEP/IGES/BREP, STL/OBJ/3MF/PLY/glTF/AMF/FBX, SVG/DXF, Bild, SCAD; ein Schritt, --stand n)
       [--einheit datei|mm|cm|m|zoll] [--massstab n] [--achse z|y] [--aufs-bett[=true|false]]
                                  ohne Optionen: Importvorgaben; achse = Achse oben, aufs-bett ohne Wert = true
  bild [pfad.png] [--ansicht iso|vorne|…|raster] [--groesse 1280x800] [--einpassen[=ids]] [--fenster]
       [--ohne-bett] [--wuerfel] [--ueberschreiben]
       [--projektion ortho|perspektive] [--kacheln iso,vorne,oben] [--nur ids] [--ausblenden ids] [--durchsichtig ids]
       [--hervorheben JSON] [--schnitt z=5[:ueber]] [--masse] [--lineal] [--gitter] [--beschriftung] [--gelenk Teil@90]
  anzeige [--ortho|--perspektive] [--raster[=false]] [--hervorheben JSON [--dauer s]]   Ansicht im Fenster schalten
  ansicht [iso|vorne|hinten|links|rechts|oben|unten] [--position x,y,z --ziel x,y,z] [--einpassen] [--weich]
                                  (auch „kamera“; ohne Angaben: Kamera lesen)
  live [--auftrag "Titel"] [--fertig] [--tempo lernen|normal|schnell|sofort] [--zeiger[=false]] [--freigeben]
                                  Live-Modus: Zeiger und Leiste im sichtbaren Fenster (ohne Angaben: Zustand lesen)
  meldungen [--seit n] [--max n] [--filter fehler|fern|kern] · meldungen --log [--zeilen n] (auch „log“)
  rpc <methode> [json]            beliebige Fern-Methode (Notausgang)
  hilfe [thema]                   diese Übersicht · mit Thema der Leitfaden des MCP (hilfe themen: Liste)
  mcp                             MCP-Server über stdio (für Claude Code und Codex)
  einrichten [--unsichtbar] [--entwicklung] [--erlauben]
                                  zeigt, wie man den MCP-Server in Claude Code und Codex einträgt (ändert nichts);
                                  --entwicklung: zweiter Eintrag formwerk-dev aus dem Repo (unsichtbar), --erlauben:
                                  Allow-Regeln für die lesenden Werkzeuge in Claude Code

Antworten (Kurzschrift): @x,y,z Punkt · "40 20" Zahlen · _ Feld leer · x|y|z Achse · gruppe=wert oder
Optionsname · fertig · oder JSON wie '{"wahl":"M3","gruppe":"groesse"}'.

Beispiele:
  formwerk-cli befehl koerper.quader @0,0,0 "60 40" 5
  formwerk-cli befehl koerper.quader --offen          (dann Zeile für Zeile: @0,0,0 · 60 40 · 5)
  formwerk-cli teile o1 kante --z 5 && formwerk-cli befehl bearbeiten.rundung 2 --teil o1:kante:7,9
  formwerk-cli bild pruefen.png --ansicht raster && formwerk-cli export stl teil.stl
  formwerk-cli --json szene | jq '.objekte[].name'

Dateipfade (stapel, rezept, bild, export …) gelten relativ zum Arbeitsordner des Aufrufs (unter npm run: INIT_CWD).

Exit: 0 ok · 1 Fehler der App · 2 Aufruf falsch · 3 keine App · 4 Zeitlimit · 130 Strg-C`;

// Thema aus der Eingabe: Groß/klein egal, ein eindeutiger Anfang genügt (hilfe bez → bezuege)
function themaFinden(eingabe: string): (typeof THEMEN)[number] | undefined {
  const t = eingabe.trim().toLowerCase();
  const da = hilfeUebersicht().themen;
  const genau = da.find((x) => x === t);
  if (genau) return genau;
  const anfang = t ? da.filter((x) => x.startsWith(t)) : [];
  return anfang.length === 1 ? anfang[0] : undefined;
}

// Formwerk-Werkzeugnamen der Themen-Texte → Befehle der CLI (die Texte sind für den MCP geschrieben)
const THEMEN_FUSSNOTE = "(CLI: Die Texte nennen die MCP-Werkzeuge; hier heißen sie ohne „formwerk_“ – formwerk_stapel = stapel, formwerk_objekt_info = info, formwerk_teile_suchen = teile, formwerk_befehl = befehl, formwerk_rezept = rezept. Übersicht: formwerk-cli hilfe)";

function hilfeAusgeben(eingabe: string | undefined, json: boolean): number {
  const u = hilfeUebersicht();
  if (eingabe === undefined) {
    process.stdout.write(json ? `${JSON.stringify({ themen: u.themen, text: u.text })}\n` : `${HILFE}\n\nHilfethemen – formwerk-cli hilfe <thema>:\n${u.text.split("\n").map((z) => `  ${z}`).join("\n")}\n`);
    return EXIT.ok;
  }
  if (eingabe.toLowerCase() === "themen") {
    process.stdout.write(json ? `${JSON.stringify({ themen: u.themen, text: u.text })}\n` : `${u.text}\n`);
    return EXIT.ok;
  }
  const thema = themaFinden(eingabe);
  const text = thema ? hilfeText(thema) : null;
  if (!thema || !text) throw new AufrufFehler(`Hilfethema „${eingabe}“ gibt es nicht – ${u.themen.length ? `Themen: ${u.themen.join(", ")}` : "keine Themen im Paket"}   (formwerk-cli hilfe themen: mit Zweck)`);
  process.stdout.write(json ? `${JSON.stringify({ thema, text })}\n` : `${text.trimEnd()}\n\n${THEMEN_FUSSNOTE}\n`);
  return EXIT.ok;
}

// abgebrochen: nach eigenem Strg-C (auch wenn Formwerk den Abbruch bestätigt) – 130 wie bei der Shell
function exitCode(e: FernFehler, strgC = false): number {
  if (e.kuerzel === "abgebrochen" && (strgC || e.daten.durch === "client")) return EXIT.abgebrochen;
  if (e.kuerzel === "keine_instanz" || e.kuerzel === "start_fehlgeschlagen" || e.kuerzel === "verbindung_weg") return EXIT.keineApp;
  if (e.kuerzel === "zeitlimit") return EXIT.zeitlimit;
  if (e.kuerzel === "params" || e.kuerzel === "anfrage" || e.kuerzel === "methode_unbekannt") return EXIT.aufruf;
  return EXIT.app;
}

function fehlerAusgeben(e: unknown, json: boolean, strgC = false): number {
  if (e instanceof AufrufFehler) {
    process.stderr.write(`${e.message}\n`);
    return EXIT.aufruf;
  }
  if (e instanceof FernFehler) {
    process.stderr.write(`${e.fuerMenschen()}\n`);
    if (json) process.stdout.write(`${JSON.stringify({ fehler: e.kuerzel, nummer: e.nummer, meldung: e.message, daten: e.daten }, null, 2)}\n`);
    return exitCode(e, strgC);
  }
  process.stderr.write(`Interner Fehler: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`);
  return EXIT.app;
}

function ausgeben(methode: string, r: unknown, json: boolean): void {
  if (json) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else {
    const z = kurzfassung(methode, r);
    process.stdout.write(`${(z.length ? z : [JSON.stringify(r, null, 2)]).join("\n")}\n`);
  }
}

// Startmodus: --start, sonst FORMWERK_START, sonst der Standard des Unterbefehls. `fest` (starten --unsichtbar)
// gewinnt immer; Unterbefehle, die nie starten (status …), hören nur auf --start. Strg-C bricht auch den Start ab.
async function verbinden(a: Argumente, standard: StartModus, abbruch: AbortSignal, fest = false): Promise<Verbunden> {
  const ausUmgebung = standard === "nie" ? undefined : process.env[FERN_UMGEBUNG.start];
  const modus = fest ? standard : wert(a, "start") !== undefined ? startModusAus(wert(a, "start")) : ausUmgebung ? startModusAus(ausUmgebung) : standard;
  return formwerkVerbinden({ client: "formwerk-cli", version: VERSION, socket: wert(a, "socket"), modus, cwd: arbeitsordner(), abbruch });
}

// Strg-C: erst den laufenden Aufruf abbrechen ($/abbrechen, Antwort abwarten), beim zweiten Mal sofort raus.
// ausloesen(): dasselbe aus der Zeileneingabe (dort fängt readline Strg-C ab); loesen(): Strg-C wieder normal.
interface Abbruch {
  signal: AbortSignal;
  ausloesen(): void;
  loesen(): void;
}
function abbruchSteuerung(): Abbruch {
  const ac = new AbortController();
  const ausloesen = () => {
    if (ac.signal.aborted) process.exit(EXIT.abgebrochen);
    process.stderr.write("Abbruch angefordert – warte auf Formwerk (nochmal Strg-C: sofort beenden)\n");
    ac.abort();
  };
  process.on("SIGINT", ausloesen);
  return { signal: ac.signal, ausloesen, loesen: () => void process.off("SIGINT", ausloesen) };
}

// befehl … --offen: Der offene Fernbefehl gehört dieser Verbindung und endet mit ihr – darum bleibt sie offen, und
// die weiteren Antworten kommen zeilenweise von stdin (je Zeile eine Antwort, Kurzschrift oder JSON). Leere Zeile,
// Strg-D (Eingabe zu Ende) oder Strg-C brechen ab: befehl.abbrechen, nichts geändert, Exit 130.
async function befehlOffen(c: FernClient, params: Record<string, unknown>, a: Argumente, json: boolean, abbruch: Abbruch): Promise<number> {
  const frist = wert(a, "frist") ? { fristMs: sekunden(wert(a, "frist") as string, "--frist") } : {};
  let r = (await aufrufen(c, "befehl.ausfuehren", params, { signal: abbruch.signal })) as BefehlErgebnis;
  ausgeben("befehl.ausfuehren", r, json);
  if (r.status !== "wartet") return EXIT.ok;
  const terminal = process.stdin.isTTY === true && process.stderr.isTTY === true;
  const rl = readline.createInterface({ input: process.stdin, output: terminal ? process.stderr : undefined, terminal });
  const zeilen = rl[Symbol.asyncIterator]();
  rl.on("SIGINT", () => {
    abbruch.ausloesen();
    rl.close();
  });
  const zu = () => rl.close();
  abbruch.signal.addEventListener("abort", zu, { once: true });
  if (!terminal) process.stderr.write("Befehl wartet – weitere Antworten zeilenweise, leere Zeile oder Eingabeende bricht ab\n");
  try {
    while (r.status === "wartet") {
      if (terminal) {
        rl.setPrompt("antwort> ");
        rl.prompt();
      }
      const n = abbruch.signal.aborted ? null : await zeilen.next();
      const zeile = n && !n.done ? n.value.trim() : "";
      if (!zeile) {
        await c.aufruf("befehl.abbrechen", {}).catch(() => {});
        process.stderr.write("Befehl abgebrochen – nichts geändert\n");
        return EXIT.abgebrochen;
      }
      let antwort: SkriptAntwort;
      try {
        antwort = antwortAus(zeile);
      } catch (e) {
        process.stderr.write(`${(e as Error).message}\n`);
        continue;
      }
      r = (await aufrufen(c, "befehl.antworten", { antworten: [antwort], offenLassen: true, ...frist, ...befehlsFrist(a, "befehl.antworten") }, { signal: abbruch.signal })) as BefehlErgebnis;
      ausgeben("befehl.antworten", r, json);
    }
    return EXIT.ok;
  } finally {
    abbruch.signal.removeEventListener("abort", zu);
    rl.close();
  }
}

async function starten(a: Argumente, json: boolean, abbruch: Abbruch): Promise<number> {
  const unsichtbar = hat(a, "unsichtbar");
  if (hat(a, "trocken")) {
    const p = programmFinden();
    const b = startBefehl(unsichtbar ? "unsichtbar" : "sichtbar", p);
    const r = { art: p.art, befehl: b.befehl, args: b.args, cwd: p.cwd ?? null };
    process.stdout.write(json ? `${JSON.stringify(r, null, 2)}\n` : `${p.art}: ${[b.befehl, ...b.args].join(" ")}${p.cwd ? `  (in ${p.cwd})` : ""}\n`);
    return EXIT.ok;
  }
  const v = unsichtbar ? await verbinden(a, "unsichtbar", abbruch.signal, true) : await verbinden(a, "andocken", abbruch.signal);
  abbruch.loesen(); // ab hier beendet Strg-C die unsichtbare Instanz (unten)
  const s = await v.client.aufruf("status", {});
  if (v.modus !== "unsichtbar") {
    if (json) process.stdout.write(`${JSON.stringify({ gestartet: v.gestartet, socket: v.client.socket, status: s }, null, 2)}\n`);
    else process.stdout.write(`${v.gestartet ? "Formwerk sichtbar gestartet" : "Formwerk läuft schon"} – ${v.client.socket}\n${kurzfassung("status", s).join("\n")}\n`);
    await v.beenden();
    return EXIT.ok;
  }
  // Unsichtbar: im Vordergrund halten, bis Strg-C oder die Instanz endet
  if (json) process.stdout.write(`${JSON.stringify({ socket: v.client.socket, pid: v.pid, nutzerdaten: v.nutzerdaten, status: s })}\n`);
  else
    process.stdout.write(
      `Unsichtbare Instanz läuft (PID ${v.pid ?? "?"})\n  Socket: ${v.client.socket}\n  In anderen Terminals: FORMWERK_FERN_SOCKET=${v.client.socket} formwerk-cli …\n  Strg-C beendet sie (Ungespeichertes geht verloren).\n`,
    );
  await new Promise<void>((fertig) => {
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(sig, () => fertig());
    v.client.beiTrennung(() => fertig());
  });
  await v.beenden();
  if (!json) process.stdout.write("Unsichtbare Instanz beendet\n");
  return EXIT.ok;
}

async function instanzenZeigen(json: boolean): Promise<number> {
  const l: InstanzBild[] = await instanzenListen();
  if (json) process.stdout.write(`${JSON.stringify(l, null, 2)}\n`);
  else if (!l.length) process.stdout.write("Keine laufende Formwerk-Instanz mit Fernsteuerung gefunden\n");
  else {
    for (const i of l) {
      const zustand = i.erreichbar ? "erreichbar" : i.lebt === false ? "veraltet (Prozess beendet)" : "antwortet nicht";
      process.stdout.write(`${i.standard ? "*" : " "} ${i.socket}  PID ${i.pid}  ${i.version}  ${i.unsichtbar ? "unsichtbar" : "sichtbar"}  ${zustand}${i.unsichtbar && i.nutzerdaten ? `  (Nutzerordner ${i.nutzerdaten})` : ""}\n`);
    }
    process.stdout.write("* = Standard (andocken). Andere: --socket PFAD bzw. FORMWERK_FERN_SOCKET=PFAD\n");
  }
  return EXIT.ok;
}

// ── einrichten: Registrierung anzeigen, nie selbst eintragen (die Konfiguration ändert der Nutzer selbst) ─────

// So startet man genau dieses Programm als MCP-Server: im Paket die Startdatei neben dem Bündel (Node im
// Formwerk-Programm), sonst dieses Skript bzw. Bündel mit dem Node, der gerade läuft
function mcpAufruf(unsichtbar: boolean): { command: string; args: string[]; env: Record<string, string> } {
  const datei = fileURLToPath(import.meta.url);
  const hier = path.dirname(datei);
  const env: Record<string, string> = unsichtbar ? { [FERN_UMGEBUNG.start]: "unsichtbar" } : {};
  const startdatei = path.join(hier, "formwerk-cli");
  if (path.basename(hier) === "fern" && path.basename(path.dirname(hier)) === "resources" && fs.existsSync(startdatei)) return { command: startdatei, args: ["mcp"], env };
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
  return { command: process.execPath, args: [datei, "mcp"], env };
}

// Codex startet stdio-MCP-Server nur mit einer kleinen Umgebung (HOME, PATH, USER, LANG …). Ohne diese fände
// der Client das sichtbare Fenster nicht (Socket unter $XDG_RUNTIME_DIR) und könnte Formwerk nicht sichtbar starten.
const CODEX_ENV_VARS = ["XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_STATE_HOME", "DBUS_SESSION_BUS_ADDRESS"];

const shWort = (t: string) => (/^[\w@%+=:,./-]+$/.test(t) ? t : `'${t.replaceAll("'", `'\\''`)}'`);

// Werkzeuge, die nur lesen (readOnly) – Claude Code darf sie ohne Rückfrage (einrichten --erlauben)
const LESENDE = ["formwerk_status", "formwerk_hilfe", "formwerk_befehle", "formwerk_szene", "formwerk_objekt_info", "formwerk_teile_suchen", "formwerk_bild", "formwerk_meldungen", "formwerk_warten"];

// Zweiter Eintrag aus dem Repo zum Ausprobieren: unsichtbar, eigener Nutzerordner, startet die
// Entwicklungsfassung – der gewohnte MCP-Eintrag bleibt die installierte Version
function entwicklungAufruf(): { command: string; args: string[]; env: Record<string, string> } | null {
  const repo = repoFinden();
  if (!repo) return null;
  return { command: process.execPath, args: [path.join(repo, "scripts", "formwerk-cli.ts"), "mcp"], env: { [FERN_UMGEBUNG.start]: "unsichtbar", [FERN_UMGEBUNG.app]: "entwicklung" } };
}

function einrichten(a: Argumente, json: boolean): number {
  const m = mcpAufruf(hat(a, "unsichtbar"));
  const dev = hat(a, "entwicklung") ? entwicklungAufruf() : null;
  if (hat(a, "entwicklung") && !dev) throw new AufrufFehler("--entwicklung geht nur aus dem Repo (scripts/formwerk-cli.ts), nicht aus dem installierten Paket");
  const devClaude = dev ? `claude mcp add formwerk-dev --scope user ${Object.entries(dev.env).map(([k, v]) => `-e ${shWort(`${k}=${v}`)} `).join("")}-- ${[dev.command, ...dev.args].map(shWort).join(" ")}` : null;
  const erlauben = hat(a, "erlauben") ? { permissions: { allow: LESENDE.map((w) => `mcp__formwerk__${w}`) } } : null;
  const befehl = [m.command, ...m.args].map(shWort).join(" ");
  const claudeEnv = Object.entries(m.env).map(([k, v]) => `-e ${shWort(`${k}=${v}`)} `).join("");
  const codexEnv = Object.entries(m.env).map(([k, v]) => `--env ${shWort(`${k}=${v}`)} `).join("");
  const claude = `claude mcp add formwerk --scope user ${claudeEnv}-- ${befehl}`;
  const codex = `codex mcp add formwerk ${codexEnv}-- ${befehl}`;
  const toml = [
    "[mcp_servers.formwerk]",
    `command = ${JSON.stringify(m.command)}`,
    `args = [${m.args.map((x) => JSON.stringify(x)).join(", ")}]`,
    `env_vars = [${CODEX_ENV_VARS.map((x) => JSON.stringify(x)).join(", ")}]   # Sitzung durchreichen (Socket, Bildschirm)`,
    "startup_timeout_sec = 60   # erster Start inkl. Geometriekern",
    "tool_timeout_sec = 960     # Befehle und Stapel dürfen bis 900 s laufen",
    ...(Object.keys(m.env).length ? ["", "[mcp_servers.formwerk.env]", ...Object.entries(m.env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`)] : []),
  ].join("\n");
  const fluechtig = /^\/tmp\/\.mount_/.test(m.command) || /^\/tmp\/\.mount_/.test(m.args[0] ?? "");
  if (json) {
    process.stdout.write(`${JSON.stringify({ mcp: m, claude, codex, codexToml: toml, codexEnvVars: CODEX_ENV_VARS, fluechtig, ...(dev && { entwicklung: { mcp: dev, claude: devClaude } }), ...(erlauben && { erlauben }) }, null, 2)}\n`);
    return EXIT.ok;
  }
  process.stdout.write(
    [
      "MCP-Server „formwerk“ eintragen – einmalig; dieser Befehl ändert selbst nichts:",
      "",
      "Claude Code (für alle Projekte):",
      `  ${claude}`,
      "  Lange Befehle: MCP_TOOL_TIMEOUT=960000 in der Umgebung von Claude Code setzen.",
      "",
      "Codex – am besten in ~/.codex/config.toml (mit env_vars und längeren Fristen):",
      ...toml.split("\n").map((z) => (z ? `  ${z}` : "")),
      "  oder per Befehl – dann env_vars wie oben in config.toml nachtragen, sonst findet Codex das sichtbare Fenster nicht:",
      `  ${codex}`,
      "",
      ...(fluechtig ? ["Achtung: Das läuft aus einem eingehängten AppImage – dieser Pfad gilt nur, solange es läuft (LIESMICH: AppImage).", ""] : []),
      ...(devClaude ? ["Zum Ausprobieren zusätzlich die Fassung aus dem Repo (unsichtbar, eigener Nutzerordner):", `  ${devClaude}`, ""] : []),
      ...(erlauben ? ["Lesende Werkzeuge ohne Rückfrage – in ~/.claude/settings.json unter permissions.allow ergänzen:", ...JSON.stringify(erlauben.permissions.allow, null, 2).split("\n").map((z) => `  ${z}`), ""] : []),
      "Prüfen: claude mcp list · codex mcp list",
    ].join("\n") + "\n",
  );
  return EXIT.ok;
}

// Trockenlauf des Parsers: dieselbe Prüfung wie beim echten Aufruf, aber ohne Verbindung. Befehle ohne Plan
// (liste, starten, mcp, einrichten, rpc) werden nur auf ihre Form geprüft.
function aufrufPruefen(a: Argumente, json: boolean): number {
  try {
    // Dieselbe Prüfung des globalen Startmodus wie beim echten Aufruf (verbinden, mcp) – nur ohne Verbindung
    if (wert(a, "start") !== undefined) startModusAus(wert(a, "start"));
    if (["liste", "starten", "mcp", "einrichten"].includes(a.befehl)) {
      process.stdout.write(`${json ? JSON.stringify({ befehl: a.befehl }) : `ok  ${a.befehl}`}\n`);
      return EXIT.ok;
    }
    if (a.befehl === "rpc") {
      const [methode, roh] = a.pos;
      if (!methode) throw new AufrufFehler("rpc <methode> [json]");
      if (roh) jsonAus(roh, "rpc");
      process.stdout.write(`${json ? JSON.stringify({ methode }) : `ok  ${methode}`}\n`);
      return EXIT.ok;
    }
    const pl = plan(a);
    process.stdout.write(`${json ? JSON.stringify({ methode: pl.methode, params: pl.params }) : `ok  ${pl.methode}`}\n`);
    return EXIT.ok;
  } catch (e) {
    return fehlerAusgeben(e, json);
  }
}

async function hauptprogramm(argv: string[]): Promise<number> {
  let a: Argumente;
  try {
    a = argumenteLesen(argv);
  } catch (e) {
    return fehlerAusgeben(e, false);
  }
  const json = hat(a, "json");
  if (a.befehl === "hilfe" || a.befehl === "help" || hat(a, "hilfe") || hat(a, "help")) {
    // hilfe <thema>: die Hilfethemen des MCP (src/fern/hilfe/*.md); ohne Thema die Befehlsübersicht samt Themenliste
    try {
      return hilfeAusgeben(a.befehl === "hilfe" || a.befehl === "help" ? a.pos[0] : undefined, json);
    } catch (e) {
      return fehlerAusgeben(e, json);
    }
  }
  if (a.befehl === "version" || hat(a, "version")) {
    process.stdout.write(`${VERSION}\n`);
    return EXIT.ok;
  }
  // --aufruf-pruefen: nur den Aufruf lesen und gegen den Argument-Parser prüfen – ohne App, ohne Verbindung, ohne Start.
  // Gibt Methode und Params aus (Exit 0) bzw. die Fehlermeldung des Parsers (Exit 2). Für Beispiele in der Dokumentation.
  if (hat(a, "aufruf-pruefen")) return aufrufPruefen(a, json);
  if (a.befehl === "mcp") {
    // nichts nach stdout außer MCP – auch keine Meldungen dieses Programms
    const { mcpStarten } = await import("../src/fern/mcp.ts");
    const start = wert(a, "start") !== undefined ? startModusAus(wert(a, "start")) : undefined;
    await mcpStarten({ version: VERSION, start: { ...(start ? { modus: start } : {}), ...(wert(a, "socket") ? { socket: wert(a, "socket") } : {}) } });
    return new Promise<number>(() => {}); // läuft, bis stdin endet (mcpStarten beendet den Prozess)
  }
  if (a.befehl === "einrichten") {
    try {
      return einrichten(a, json);
    } catch (e) {
      return fehlerAusgeben(e, json);
    }
  }
  if (a.befehl === "liste") return await instanzenZeigen(json);
  let v: Verbunden | null = null;
  const abbruch = abbruchSteuerung();
  try {
    if (a.befehl === "starten") return await starten(a, json, abbruch);
    if (a.befehl === "rpc") {
      const [methode, roh] = a.pos;
      if (!methode) throw new AufrufFehler("rpc <methode> [json]");
      let params: Record<string, unknown> = {};
      if (roh) {
        try {
          params = JSON.parse(roh) as Record<string, unknown>;
        } catch {
          throw new AufrufFehler("rpc: Params sind kein gültiges JSON");
        }
      }
      v = await verbinden(a, "andocken", abbruch.signal);
      const z = wert(a, "zeitlimit");
      ausgeben(methode, await v.client.roh(methode, params, { signal: abbruch.signal, ...(z ? { zeitlimitMs: sekunden(z, "--zeitlimit") } : {}) }), json);
      return EXIT.ok;
    }
    const pl = plan(a);
    v = await verbinden(a, pl.start ?? "andocken", abbruch.signal);
    if (pl.methode === "befehl.ausfuehren" && pl.params.offenLassen === true) return await befehlOffen(v.client, pl.params, a, json, abbruch);
    const z = wert(a, "zeitlimit");
    const istBefehl = pl.methode === "befehl.ausfuehren" || pl.methode === "befehl.antworten" || pl.methode === "stapel.ausfuehren";
    // Fortschritt ($/fortschritt) im Terminal auf stderr – eine Zeile, die sich überschreibt
    const fortschritt = process.stderr.isTTY ? (anteil: number | undefined, text: string) => void process.stderr.write(`\r\x1b[2K${anteil === undefined ? "" : `${Math.round(anteil * 100)} % `}${text.slice(0, 100)}`) : undefined;
    let r: unknown;
    try {
      r = await aufrufen(v.client, pl.methode, pl.params, { signal: abbruch.signal, ...(z && !istBefehl ? { zeitlimitMs: sekunden(z, "--zeitlimit") } : {}), ...(fortschritt && { onFortschritt: fortschritt }) });
    } finally {
      if (fortschritt) process.stderr.write("\r\x1b[2K");
    }
    ausgeben(pl.methode, r, json);
    return EXIT.ok;
  } catch (e) {
    return fehlerAusgeben(e, json, abbruch.signal.aborted);
  } finally {
    abbruch.loesen();
    if (v?.modus === "unsichtbar") process.stderr.write("Unsichtbare Instanz wird beendet\n");
    await v?.beenden();
  }
}

// über die verallgemeinerte Signatur: Params kommen hier zusammengesetzt aus dem Terminal
function aufrufen(c: FernClient, m: Methode, params: Record<string, unknown>, o: { signal: AbortSignal; zeitlimitMs?: number; onFortschritt?: (anteil: number | undefined, text: string) => void }): Promise<unknown> {
  return c.aufruf(m, params as never, o);
}

process.exitCode = await hauptprogramm(process.argv.slice(2));
