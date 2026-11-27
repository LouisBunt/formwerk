// Beispiele der Fern-CLI in den Unterlagen: jeder Aufruf von „formwerk-cli …“ in LIESMICH.md (Wurzel und formwerk/),
// docs/fernsteuerung.md und – wo vorhanden – den internen Entwürfen läuft durch den Argument-Parser der CLI (Schalter --aufruf-pruefen: ohne App, ohne Verbindung).
// Ein Beispiel, das der Parser ablehnt (veralteter Schalter, falsche Form), macht den Test rot.
// Gezählt werden Zeilen in Codeblöcken und Inline-Code; Beschreibungen der Form („<id>“, „[--z 5]“, „…“, „|“ als
// Auswahl) sind keine Beispiele und werden übersprungen. Shell-Verkettung (&&, ;, |) wird getrennt, Kommentare ab „ # “
// fallen weg.
//   node scripts/cli-beispiele-test.ts
// Umgebung: BEISPIEL_DATEIEN=a.md:b.md ersetzt die Quellen (für die Gegenprobe mit einer Kopie).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const formwerk = path.resolve(new URL("..", import.meta.url).pathname);
const wurzel = path.resolve(formwerk, "..");
const cli = path.join(formwerk, "scripts", "formwerk-cli.ts");
const quellen = process.env.BEISPIEL_DATEIEN
  ? process.env.BEISPIEL_DATEIEN.split(":")
  : [
      path.join(wurzel, "LIESMICH.md"),
      path.join(formwerk, "LIESMICH.md"),
      path.join(wurzel, "docs", "fernsteuerung.md"),
      path.join(wurzel, "entwurf", "fern.md"),
    ].filter((f) => fs.existsSync(f)); // der öffentliche Export lässt Wurzel-LIESMICH und entwurf/ weg

interface Beispiel {
  quelle: string;
  zeile: number;
  args: string[];
  text: string;
}

// Shell-Wörter mit einfachen und doppelten Anführungszeichen; null bei offener Anführung
function woerter(t: string): string[] | null {
  const r: string[] = [];
  let w = "";
  let da = false;
  let q: string | null = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i] as string;
    if (q) {
      if (c === q) q = null;
      else if (q === '"' && c === "\\" && i + 1 < t.length) w += t[++i];
      else w += c;
    } else if (c === "'" || c === '"') {
      q = c;
      da = true;
    } else if (c === "\\" && i + 1 < t.length) {
      w += t[++i];
      da = true;
    } else if (/\s/.test(c)) {
      if (w || da) r.push(w);
      w = "";
      da = false;
    } else {
      w += c;
      da = true;
    }
  }
  if (q) return null;
  if (w || da) r.push(w);
  return r;
}

// trennt eine Zeile an Verkettungen außerhalb von Anführungszeichen, kappt Kommentare
function segmente(zeile: string): string[] {
  const r: string[] = [];
  let akt = "";
  let q: string | null = null;
  for (let i = 0; i < zeile.length; i++) {
    const c = zeile[i] as string;
    if (q) {
      if (c === q) q = null;
      akt += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      akt += c;
    } else if (c === "#" && (i === 0 || /\s/.test(zeile[i - 1] as string))) break;
    else if (c === "&" && zeile[i + 1] === "&") {
      r.push(akt);
      akt = "";
      i++;
    } else if (c === "|" && zeile[i + 1] === "|") {
      r.push(akt);
      akt = "";
      i++;
    } else if (c === "|" || c === ";") {
      r.push(akt);
      akt = "";
    } else akt += c;
  }
  r.push(akt);
  return r.map((s) => s.trim()).filter(Boolean);
}

const istCli = (t: string) => /(^|\/)formwerk-cli(\.ts|\.mjs)?$/.test(t);

// Argumente hinter dem Programmnamen, wenn das Segment ein CLI-Aufruf ist
function aufrufArgs(seg: string): string[] | null {
  const w = woerter(seg.replace(/^\$\s+/, ""));
  if (!w || !w.length) return null;
  let i = 0;
  while (w[i] && /^[A-Z_]+=/.test(w[i] as string)) i++; // Umgebungsvariablen davor
  if (w[i] === "node" && w[i + 1] && istCli(w[i + 1] as string)) return w.slice(i + 2);
  if (w[i] === "npm" && w[i + 1] === "run" && w[i + 2] === "fern" && w[i + 3] === "--") return w.slice(i + 4);
  if (w[i] && istCli(w[i] as string)) return w.slice(i + 1);
  return null;
}

// Beschreibungen der Form statt echter Aufrufe
const BESCHREIBUNG = /[<>\[\]…]|\.\.\.|\\\|/;

// Unterbefehle, die ohne weitere Angabe kein Aufruf sind
const NUR_NAMEN = new Set(["rezept"]);

function sammeln(datei: string): Beispiel[] {
  const zeilen = fs.readFileSync(datei, "utf8").split("\n");
  const r: Beispiel[] = [];
  let block = false;
  const pruefen = (text: string, zeile: number) => {
    for (const seg of segmente(text)) {
      const args = aufrufArgs(seg);
      if (!args || BESCHREIBUNG.test(seg)) continue;
      // im Fließtext nur als Name genannt („CLI `formwerk-cli rezept`“), kein vollständiger Aufruf
      if (!block && args.length === 1 && NUR_NAMEN.has(args[0] as string)) continue;
      // „formwerk-cli mcp“ ohne weiteres im Fließtext einer Registrierung (… -- formwerk-cli mcp) ist ein Beispiel wie jedes
      r.push({ quelle: path.relative(wurzel, datei), zeile, args, text: seg });
    }
  };
  zeilen.forEach((z, i) => {
    if (/^\s*```/.test(z)) {
      block = !block;
      return;
    }
    if (block) {
      // Ausgaben im Block („Formwerk 0.2.0 läuft …“, JSON) beginnen nicht mit dem Programmnamen und fallen heraus
      pruefen(z.replace(/^\s*\$\s+/, ""), i + 1);
      return;
    }
    // Inline-Code im Fließtext und in Tabellen
    for (const m of z.matchAll(/`([^`]+)`/g)) pruefen(m[1] as string, i + 1);
  });
  return r;
}

// Beispiele nennen JSON-Dateien („stapel halter.json“), die es nur beim Leser gibt: der Parser liest sie, darum
// liegt im Arbeitsordner des Aufrufs für jede genannte Datei ein leerer Stapel
const arbeit = fs.mkdtempSync(path.join(os.tmpdir(), "cli-beispiele-"));
process.on("exit", () => fs.rmSync(arbeit, { recursive: true, force: true }));

function pruefenAufruf(args: string[]): { exit: number; fehler: string } {
  for (const t of args) {
    if (!/\.json$/.test(t) || t.startsWith("/") || t.startsWith("~") || t.includes("..")) continue;
    const ziel = path.join(arbeit, t);
    fs.mkdirSync(path.dirname(ziel), { recursive: true });
    if (!fs.existsSync(ziel)) fs.writeFileSync(ziel, '{"schritte":[]}');
  }
  const p = spawnSync(process.execPath, [cli, "--aufruf-pruefen", ...args], { encoding: "utf8", timeout: 20000, cwd: arbeit, env: { ...process.env, FORMWERK_FERN_START: "nie" } });
  return { exit: p.status ?? -1, fehler: `${p.stderr}${p.stdout}`.trim().split("\n")[0] ?? "" };
}

let n = 0;
const fall = (name: string, f: () => void) => {
  f();
  n++;
  console.log(`  ok  ${name}`);
};

// ── Selbstprüfung der Auswertung (ohne Dateien) ──────────────────────────────────────────────────────────────
fall("Auswertung: Aufruf, Verkettung, Kommentar, Anführung", () => {
  assert.deepEqual(aufrufArgs("formwerk-cli befehl koerper.quader @0,0,0 \"60 40\" 5"), ["befehl", "koerper.quader", "@0,0,0", "60 40", "5"]);
  assert.deepEqual(segmente("formwerk-cli bild a.png && formwerk-cli export b.stl # Kommentar"), ["formwerk-cli bild a.png", "formwerk-cli export b.stl"]);
  assert.deepEqual(segmente("formwerk-cli --json szene | jq '.objekte[].name'").map((s) => aufrufArgs(s)), [["--json", "szene"], null]);
  assert.deepEqual(aufrufArgs("node scripts/formwerk-cli.ts status"), ["status"]);
  assert.deepEqual(aufrufArgs("npm run fern -- status"), ["status"]);
  assert.equal(aufrufArgs("claude mcp add formwerk -- formwerk-cli mcp"), null);
});

fall("Gegenprobe im Test: ein veralteter Schalter wird vom Parser abgelehnt", () => {
  assert.equal(pruefenAufruf(["teile", "o1", "kante", "--z", "5", "--auswaehlen"]).exit, 2);
  assert.equal(pruefenAufruf(["teile", "o1", "kante", "--z", "5"]).exit, 0);
  assert.equal(pruefenAufruf(["gibtesnicht"]).exit, 2);
});

fall("Trockenlauf prüft auch die globalen Schalter wie der echte Aufruf (ungültiger Startmodus)", () => {
  assert.equal(pruefenAufruf(["--start", "unsinn", "status"]).exit, 2);
  assert.equal(pruefenAufruf(["--start", "unsinn", "mcp"]).exit, 2);
  assert.equal(pruefenAufruf(["--start", "nie", "status"]).exit, 0);
});

// ── Hilfethemen der CLI (wie formwerk_hilfe im MCP) ─────────────────────────────────────────────────────────
const { hilfeText, THEMEN } = await import("../src/fern/hilfe.ts");
function cliLauf(args: string[], o: { cwd?: string; env?: Record<string, string | undefined> } = {}): { exit: number; out: string; err: string } {
  const env: Record<string, string | undefined> = { ...process.env, FORMWERK_FERN_START: "nie", ...o.env };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k]; // undefined = Variable entfernen
  const p = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", timeout: 30000, cwd: o.cwd ?? arbeit, env: env as NodeJS.ProcessEnv });
  return { exit: p.status ?? -1, out: p.stdout, err: p.stderr };
}

fall("hilfe <thema> gibt das Hilfethema des MCP aus; ohne Thema Übersicht samt Themenliste", () => {
  for (const t of THEMEN) {
    const r = cliLauf(["hilfe", t]);
    assert.equal(r.exit, 0, `${t}: ${r.err}`);
    assert.ok(r.out.startsWith((hilfeText(t) ?? "").trim()), `hilfe ${t} beginnt mit dem Text des MCP-Themas`);
    assert.match(r.out.slice((hilfeText(t) ?? "").trim().length), /formwerk_stapel = stapel/, "Fußnote: MCP-Werkzeugnamen → CLI-Befehle");
  }
  const u = cliLauf(["hilfe"]);
  assert.equal(u.exit, 0);
  assert.match(u.out, /formwerk-cli mcp|mcp {2,}MCP-Server/, "die Befehlsübersicht bleibt");
  assert.match(u.out, /Hilfethemen/);
  for (const t of THEMEN) assert.match(u.out, new RegExp(`^\\s*${t}\\b`, "m"), `Themenliste nennt ${t}`);
  const nur = cliLauf(["hilfe", "themen"]);
  assert.equal(nur.exit, 0);
  assert.doesNotMatch(nur.out, /Aufruf: formwerk-cli/, "hilfe themen: nur die Liste");
  for (const t of THEMEN) assert.match(nur.out, new RegExp(`^${t}:`, "m"));
});

fall("hilfe: Groß/klein und eindeutiger Anfang gelten, unbekanntes Thema → klare Meldung mit der Liste (Exit 2)", () => {
  assert.ok(cliLauf(["hilfe", "Stapel"]).out.startsWith((hilfeText("stapel") ?? "").trim()));
  assert.ok(cliLauf(["hilfe", "bez"]).out.startsWith((hilfeText("bezuege") ?? "").trim()));
  const f = cliLauf(["hilfe", "gibtesnicht"]);
  assert.equal(f.exit, 2);
  assert.match(f.err, /Hilfethema „gibtesnicht“ gibt es nicht/);
  for (const t of THEMEN) assert.match(f.err, new RegExp(`\\b${t}\\b`));
  assert.equal(f.out, "", "nichts auf stdout");
  // k… ist mehrdeutig (kurzschrift, kosten) → ebenfalls Meldung statt Raten
  assert.equal(cliLauf(["hilfe", "k"]).exit, 2);
  const j = JSON.parse(cliLauf(["--json", "hilfe", "stapel"]).out) as { thema: string; text: string };
  assert.equal(j.thema, "stapel");
  assert.equal(j.text.trim(), (hilfeText("stapel") ?? "").trim());
});

// ── Aufrufform: Befehle nachschlagen, Dateipfade, --name (Plan der Methode, ohne App) ───────────────────────
const plan = (args: string[], o: { cwd?: string; env?: Record<string, string | undefined> } = {}) => {
  const r = cliLauf(["--aufruf-pruefen", "--json", ...args], o);
  return { ...r, plan: r.exit === 0 ? (JSON.parse(r.out) as { methode: string; params: Record<string, unknown> }) : null };
};

fall("befehle: --schema und --ablauf, mehrere Ids als Wörter oder --ids, auch mit --voll (nicht mehr 0 Treffer)", () => {
  assert.deepEqual(plan(["befehle", "--ids", "koerper.zylinder", "--schema"]).plan, { methode: "befehle.liste", params: { ids: ["koerper.zylinder"], detail: "schema" } });
  assert.deepEqual(plan(["befehle", "koerper.quader", "koerper.zylinder", "--voll"]).plan, { methode: "befehle.liste", params: { ids: ["koerper.quader", "koerper.zylinder"] } }, "Ids als Wörter: ids statt Suchtext, --voll lässt detail weg");
  assert.deepEqual(plan(["befehle", "--ids", "koerper.quader,koerper.zylinder", "--voll"]).plan?.params, { ids: ["koerper.quader", "koerper.zylinder"] });
  assert.deepEqual(plan(["befehle", "koerper.quader", "koerper.zylinder", "--ablauf"]).plan?.params, { ids: ["koerper.quader", "koerper.zylinder"], detail: "hilfe" });
  // gewöhnliche Wörter bleiben Suchtext
  assert.deepEqual(plan(["befehle", "loch", "bohren"]).plan?.params, { suche: "loch bohren", detail: "liste" });
  // --schema ohne Auswahl wäre alle Befehle
  assert.equal(plan(["befehle", "--schema"]).exit, 2);
  // befehl <id> --ablauf / --schema: Nachschlagen statt Ausführen
  assert.deepEqual(plan(["befehl", "koerper.zylinder", "--ablauf"]).plan, { methode: "befehle.liste", params: { ids: ["koerper.zylinder"], detail: "hilfe" } });
  assert.deepEqual(plan(["befehl", "koerper.zylinder", "--schema"]).plan, { methode: "befehle.liste", params: { ids: ["koerper.zylinder"], detail: "schema" } });
  assert.equal(plan(["befehl", "koerper.zylinder", "@0,0,0", "--schema"]).exit, 2, "Antworten und --schema schließen sich aus");
});

fall("befehl: --name, --als und --parameter wirken (statt still ignoriert zu werden)", () => {
  const p = plan(["befehl", "koerper.quader", "@0,0,0", "60 40", "5", "--name", "Fuß", "--als", "$fuss"]).plan!;
  assert.equal(p.methode, "befehl.ausfuehren");
  assert.equal(p.params.name, "Fuß");
  assert.equal(p.params.als, "$fuss");
  assert.deepEqual(plan(["befehl", "koerper.kugel", "--parameter", '{"mitte":[0,0,0],"radius":5}']).plan?.params, { id: "koerper.kugel", parameter: { mitte: [0, 0, 0], radius: 5 }, ausgabe: "kurz" });
  assert.equal(plan(["befehl", "koerper.kugel", "--parameter", "{kaputt"]).exit, 2);
  assert.equal(plan(["befehl", "koerper.kugel", "5", "--parameter", "{}"]).exit, 2, "parameter oder Antworten");
  assert.equal(plan(["befehl", "koerper.quader", "--als", "fuss"]).exit, 2, "Alias beginnt mit $");
  assert.equal(plan(["objekt", "o1", "--name", "x"]).plan?.params.name, "x", "objekt --name benennt weiter um");
});

fall("erzeuger: Schema als Kurztext – alle Erzeuger, eine Art oder die eines Objekts", () => {
  assert.deepEqual(plan(["erzeuger"]).plan, { methode: "erzeuger.schema", params: {} });
  assert.deepEqual(plan(["erzeuger", "quader"]).plan?.params, { art: "quader" });
  assert.deepEqual(plan(["erzeuger", "--objekt", "Gehäuse"]).plan?.params, { id: "Gehäuse" });
  assert.equal(plan(["erzeuger", "quader", "zylinder"]).exit, 2);
});

fall("Dateipfade (stapel, rezept anlegen/aendern) gelten im Arbeitsordner des Aufrufers – auch unter npm (INIT_CWD); Fehler nennt den vollen Pfad", () => {
  const aufrufer = fs.mkdtempSync(path.join(os.tmpdir(), "cli-aufrufer-"));
  const eigener = fs.mkdtempSync(path.join(os.tmpdir(), "cli-eigener-"));
  try {
    fs.mkdirSync(path.join(aufrufer, "teile"));
    fs.writeFileSync(path.join(aufrufer, "teile", "halter.json"), '{"schritte":[{"befehl":"koerper.quader"}],"name":"Halter"}');
    fs.writeFileSync(path.join(aufrufer, "rezept.json"), '{"name":"Dose","parameter":{"b":10},"schritte":[{"befehl":"koerper.quader"}],"ergebnis":["$a"]}');
    // npm run fern -- stapel …: der Prozess läuft im Paketordner (eigener), INIT_CWD nennt den Aufrufer
    const npm = { npm_lifecycle_event: "fern", INIT_CWD: aufrufer, npm_package_json: path.join(eigener, "package.json") };
    const s = plan(["stapel", "teile/halter.json"], { cwd: eigener, env: npm });
    assert.equal(s.exit, 0, s.err);
    assert.equal(s.plan?.methode, "stapel.ausfuehren");
    assert.equal(s.plan?.params.name, "Halter");
    const r = plan(["rezept", "anlegen", "rezept.json"], { cwd: eigener, env: npm });
    assert.equal(r.exit, 0, r.err);
    assert.equal(r.plan?.params.name, "Dose");
    const a = plan(["rezept", "aendern", "Dose", "rezept.json"], { cwd: eigener, env: npm });
    assert.equal(a.exit, 0, a.err);
    // ohne npm gilt der eigene Arbeitsordner – INIT_CWD allein (z. B. aus der Umgebung geerbt) ändert nichts
    assert.equal(plan(["stapel", "teile/halter.json"], { cwd: aufrufer, env: { npm_lifecycle_event: undefined, npm_command: undefined, INIT_CWD: eigener } }).exit, 0, "ohne npm: Arbeitsordner");
    assert.equal(plan(["stapel", "teile/halter.json"], { cwd: eigener, env: { npm_lifecycle_event: undefined, npm_command: undefined, INIT_CWD: aufrufer } }).exit, 2, "ohne npm: INIT_CWD zählt nicht");
    // von einem anderen npm-Lauf geerbt (Tests, eigene Skripte): die CLI läuft nicht im Paketordner → ihr Arbeitsordner zählt
    const geerbt = { npm_lifecycle_event: "test", INIT_CWD: eigener, npm_package_json: path.join(eigener, "package.json") };
    assert.equal(plan(["stapel", "teile/halter.json"], { cwd: aufrufer, env: geerbt }).exit, 0, "geerbtes npm: Arbeitsordner");
    assert.equal(plan(["stapel", "teile/halter.json"], { cwd: aufrufer, env: { ...geerbt, npm_package_json: undefined } }).exit, 0, "npm ohne Paketangabe: Arbeitsordner");
    // fehlende Datei: der aufgelöste Pfad und der Arbeitsordner stehen in der Meldung
    const f = plan(["stapel", "gibtsnicht.json"], { cwd: eigener, env: { npm_lifecycle_event: undefined, npm_command: undefined } });
    assert.equal(f.exit, 2);
    assert.ok(f.err.includes(path.join(fs.realpathSync(eigener), "gibtsnicht.json")) || f.err.includes(path.join(eigener, "gibtsnicht.json")), f.err);
    assert.match(f.err, /nicht gefunden/);
    assert.match(f.err, /Arbeitsordner/);
    // absolute Pfade und „-“ bleiben
    assert.equal(plan(["stapel", path.join(aufrufer, "teile", "halter.json")], { cwd: eigener, env: { npm_lifecycle_event: undefined, npm_command: undefined } }).exit, 0);
  } finally {
    fs.rmSync(aufrufer, { recursive: true, force: true });
    fs.rmSync(eigener, { recursive: true, force: true });
  }
});

// ── Beispiele aus den Unterlagen ─────────────────────────────────────────────────────────────────────────────
const alle: Beispiel[] = [];
for (const q of quellen) {
  assert.ok(fs.existsSync(q), `Quelle fehlt: ${q}`);
  alle.push(...sammeln(q));
}

fall(`es gibt Beispiele in jeder Quelle (${alle.length} insgesamt)`, () => {
  // Die Wurzel-LIESMICH.md nennt die CLI derzeit nicht; enthält eine Quelle den Namen, muss die Auswertung dort etwas finden
  for (const q of quellen) if (/formwerk-cli/.test(fs.readFileSync(q, "utf8"))) assert.ok(alle.some((b) => b.quelle === path.relative(wurzel, q)), `keine CLI-Beispiele gefunden in ${q}`);
  if (!process.env.BEISPIEL_DATEIEN) assert.ok(alle.length >= 30, `nur ${alle.length} Beispiele gefunden – Auswertung kaputt?`);
});

const falsch: string[] = [];
for (const b of alle) {
  const r = pruefenAufruf(b.args);
  if (r.exit !== 0) falsch.push(`${b.quelle}:${b.zeile}  formwerk-cli ${b.args.join(" ")}\n      → ${r.fehler}`);
}
fall("jedes Beispiel besteht den Argument-Parser", () => {
  assert.equal(falsch.length, 0, `${falsch.length} Beispiel(e) vom Parser abgelehnt:\n  ${falsch.join("\n  ")}`);
});

console.log(`\nAlle ${n} CLI-Beispiel-Tests bestanden (${alle.length} Aufrufe aus ${quellen.length} Dateien).`);
