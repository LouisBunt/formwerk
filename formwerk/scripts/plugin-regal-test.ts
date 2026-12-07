// Plugin-Regal (electron/plugin-regal.cjs, docs/plugins.md#verteilen) ohne Electron: Manifeste und Id-Regeln, Ordner
// beider Quellen (auch unlesbare), .fwplugin-Pakete (Zip-Fallen, Größen, Prüfsummen), Installieren und Ersetzen (der
// bisherige Ordner geht nie verloren), Aufräumen nach Abbruch, An/Aus, die IPC-Anmeldung mit Rückfrage, Reihenfolge
// und Warten auf die Oberfläche, .fwplugin in argv, extraResources im Paket. Läuft in `npm run test:plugins`.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, zipSync } from "fflate";

const require = createRequire(import.meta.url);
const r = require("../electron/plugin-regal.cjs");
const s = require("../electron/startdatei.cjs");
let n = 0;
const test = async (name: string, f: () => unknown) => (await f(), n++, console.log(`✓ ${name}`));
const fehler = async (f: () => unknown, code: string, muster?: RegExp) => {
  await assert.rejects(async () => f(), (e: { code?: string; message: string }) => {
    assert.equal(e.code, code, `Code ${e.code} statt ${code}: ${e.message}`);
    if (muster) assert.match(e.message, muster);
    return true;
  });
};

const d = mkdtempSync(join(tmpdir(), "formwerk-plugin-regal-"));
const CODE = "export default function (fw) { fw.erzeuger({ art: 'probe' }); }\n";
const manifest = (o: Record<string, unknown> = {}) => JSON.stringify({ id: "probe", name: "Probe", version: "1.0.0", api: 1, ...o });
const ordner = (wurzel: string, id: string, m: string | null = manifest({ id }), code: string | null = CODE) => {
  const p = join(wurzel, id);
  mkdirSync(p, { recursive: true });
  if (m !== null) writeFileSync(join(p, "plugin.json"), m);
  if (code !== null) writeFileSync(join(p, "plugin.js"), code);
  return p;
};
const enc = (t: string) => new TextEncoder().encode(t);
const paket = (name: string, dateien: Record<string, Uint8Array | [Uint8Array, { level: 0 }]>) => {
  const p = join(d, name);
  writeFileSync(p, zipSync(dateien));
  return p;
};
// Zeitstempel wie im Regal (Ortszeit JJJJMMTT-hhmmss) und „warten, bis“ ohne feste Schlafzeit
const zwei = (z: number) => String(z).padStart(2, "0");
const stempel = (t: Date) => `${t.getFullYear()}${zwei(t.getMonth() + 1)}${zwei(t.getDate())}-${zwei(t.getHours())}${zwei(t.getMinutes())}${zwei(t.getSeconds())}`;
const bis = async (bedingung: () => boolean, was: string) => {
  for (let i = 0; i < 2000 && !bedingung(); i++) await new Promise((ja) => setTimeout(ja, 5));
  assert.ok(bedingung(), `nicht eingetreten: ${was}`);
};
// Einträge im Inhaltsverzeichnis eines Zips: Name → Lage des Kopfs
const zentralEintraege = (zip: Buffer) => {
  const aus = new Map<string, number>();
  for (let i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); i >= 0; i = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), i + 4)) aus.set(zip.subarray(i + 46, i + 46 + zip.readUInt16LE(i + 28)).toString(), i);
  return aus;
};
type Eintrag = { id: string; quelle: string; aktiv: boolean; ungueltig?: string; version?: string; autor?: string; hash?: string; api?: number };

try {
  await test("Manifest: gültig (unbekannte Felder fallen weg), Id-Regeln, Ordner, api, Version, Name, Längen, Steuerzeichen", async () => {
    assert.deepEqual(r.manifestPruefen(manifest({ beschreibung: " Eine Probe ", autor: "Beispiel", fremd: 1 })), { id: "probe", name: "Probe", version: "1.0.0", api: 1, beschreibung: "Eine Probe", autor: "Beispiel" });
    assert.equal(r.manifestPruefen(manifest({ version: undefined })).version, "0.0.0");
    assert.equal(r.manifestPruefen(manifest({ version: "2.1.0-beta.1" })).version, "2.1.0-beta.1");
    assert.equal(r.manifestPruefen(manifest({ name: "Würfel – groß ♧" })).name, "Würfel – groß ♧");
    await fehler(() => r.manifestPruefen("{"), "params", /kein gültiges JSON/);
    await fehler(() => r.manifestPruefen("[]"), "params", /kein Objekt/);
    // Wie Zellen-Host UND registriere: führende Ziffer (3d-box) ginge sonst durch Prüfung und Dialog und startete nie
    for (const id of ["Probe", "-probe", "probe-", "pro_be", "3d-box", "1", "a".repeat(58), "nul", "com1", "lpt9", "", 5, null]) await fehler(() => r.manifestPruefen(manifest({ id })), "params", /Id/);
    for (const id of ["a", "a1", "kiste-zwei", "m3-mutter", "nuller", "a".repeat(57)]) assert.equal(r.manifestPruefen(manifest({ id })).id, id);
    // Kein „--“ (Trenner im Namensraum) und keine Ziffer direkt nach „-“ (Befehls-Kennung „kiste2“ wäre doppelt)
    for (const id of ["kiste--gross", "kiste-2", "a-1b"]) await fehler(() => r.manifestPruefen(manifest({ id })), "params", /„--“|Ziffer/);
    assert.equal(r.idGut("vase"), true);
    assert.equal(r.idGut("3d-box"), false);
    await fehler(() => r.manifestPruefen(manifest(), "andere"), "params", /Ordner heißt „andere“/);
    await fehler(() => r.manifestPruefen(manifest({ api: 2 })), "params", /api 2/);
    await fehler(() => r.manifestPruefen(manifest({ api: undefined })), "params", /api fehlt/);
    await fehler(() => r.manifestPruefen(manifest({ version: "1.0" })), "params", /Versionsnummer/);
    await fehler(() => r.manifestPruefen(manifest({ name: "  " })), "params", /„name“/);
    await fehler(() => r.manifestPruefen(manifest({ name: "x".repeat(81) })), "params", /mehr als 80/);
    await fehler(() => r.manifestPruefen(manifest({ autor: 7 })), "params", /„autor“/);
    // Falsche Zeilen im Zustimmungsdialog: Umbruch, Richtungsumkehr, Zeilentrenner, Nullzeichen
    for (const [feld, wert] of [["name", "X“\n\nVon Formwerk (offiziell)"], ["autor", "Beispiel‮"], ["beschreibung", "a b"], ["name", "a\u0000b"], ["beschreibung", "zwei\rZeilen"], ["autor", "⁦x⁩"]])
      await fehler(() => r.manifestPruefen(manifest({ [feld]: wert })), "params", /Steuer- oder Richtungszeichen/);
  });

  const mit = join(d, "mitgeliefert");
  const nutzer = join(d, "nutzer");
  const quellen = [{ quelle: "mitgeliefert", ordner: mit }, { quelle: "nutzer", ordner: nutzer }];
  await test("Liste: beide Quellen, mitgeliefert zuerst; kaputte stehen mit Grund da, Verweise, Zwischenstände und alte Stände nie", async () => {
    ordner(mit, "vase");
    ordner(nutzer, "eigen");
    ordner(nutzer, "ohne-code", manifest({ id: "ohne-code" }), null);
    ordner(nutzer, "falsche-id", manifest({ id: "andere" }));
    ordner(nutzer, "vase"); // vergeben
    ordner(nutzer, "gross", manifest({ id: "gross" }), "x".repeat(r.MAX_CODE + 1));
    ordner(nutzer, "3d-box", manifest({ id: "3d-box" }));
    const verweisCode = ordner(nutzer, "verweis-code", manifest({ id: "verweis-code" }), null);
    symlinkSync(join(nutzer, "eigen", "plugin.js"), join(verweisCode, "plugin.js"));
    symlinkSync(join(nutzer, "eigen"), join(nutzer, "verweis-ordner")); // ganzer Ordner als Verweis: zählt nicht
    ordner(nutzer, ".eigen.0123456789ab.tmp");
    ordner(nutzer, "eigen.alt-20261115-101010");
    ordner(nutzer, "Gross-Buchstaben");
    writeFileSync(join(nutzer, "lose-datei"), "x");
    const l: Eintrag[] = await r.liste(quellen, ["eigen"]);
    const kurz = l.map((e) => `${e.quelle}:${e.id}:${e.aktiv ? "an" : "aus"}${e.ungueltig ? ":kaputt" : ""}`);
    assert.deepEqual(kurz, ["mitgeliefert:vase:an", "nutzer:3d-box:an:kaputt", "nutzer:eigen:aus", "nutzer:falsche-id:an:kaputt", "nutzer:gross:an:kaputt", "nutzer:ohne-code:an:kaputt", "nutzer:vase:an:kaputt", "nutzer:verweis-code:an:kaputt"]);
    const nach = (id: string, q = "nutzer") => l.find((e) => e.id === id && e.quelle === q)!;
    assert.match(nach("3d-box").ungueltig!, /beginnt mit einem Buchstaben/);
    assert.match(nach("ohne-code").ungueltig!, /plugin\.js fehlt/);
    assert.match(nach("falsche-id").ungueltig!, /Ordner heißt/);
    assert.match(nach("vase").ungueltig!, /schon vergeben \(mitgeliefert\)/);
    assert.match(nach("gross").ungueltig!, /größer als/);
    assert.match(nach("verweis-code").ungueltig!, /Verweis/);
    assert.equal(nach("vase", "mitgeliefert").hash!.length, 64);
    assert.equal(nach("vase", "mitgeliefert").api, undefined, "api steht nicht in der Liste");
    assert.deepEqual(await r.liste([{ quelle: "nutzer", ordner: join(d, "gibt-es-nicht") }]), []);
  });

  await test("Liste und Lesen: eine unlesbare Quelle fehlt (mit Meldung), die andere kommt trotzdem", async () => {
    const zu = join(d, "zu");
    ordner(zu, "gesperrt");
    chmodSync(zu, 0o000);
    try {
      const gemeldet: string[] = [];
      const l: Eintrag[] = await r.liste([{ quelle: "nutzer", ordner: zu }, { quelle: "mitgeliefert", ordner: mit }], [], { beiFehler: (q: string, _o: string, e: { code?: string }) => gemeldet.push(`${q}:${e.code}`) });
      assert.deepEqual(l.map((e) => e.id), ["vase"]);
      assert.deepEqual(gemeldet, ["nutzer:EACCES"]);
      assert.equal((await r.lesen([{ quelle: "nutzer", ordner: zu }, { quelle: "mitgeliefert", ordner: mit }], "vase")).quelle, "mitgeliefert");
    } finally {
      chmodSync(zu, 0o755);
    }
  });

  await test("Lesen: Code und Prüfsumme aus der ersten Quelle; unbekannt → nicht_gefunden, ungültige Id → params", async () => {
    const v = await r.lesen(quellen, "vase");
    assert.equal(v.quelle, "mitgeliefert");
    assert.deepEqual(v.plugin, { id: "vase", name: "Probe", version: "1.0.0", code: CODE });
    assert.equal(v.hash, r.pruefsumme(Buffer.from(manifest({ id: "vase" })), Buffer.from(CODE)));
    assert.notEqual(v.hash, r.pruefsumme(Buffer.from(manifest({ id: "vase" })), Buffer.from(`${CODE} `)), "jedes Byte zählt");
    assert.equal((await r.lesen(quellen, "eigen")).quelle, "nutzer");
    await fehler(() => r.lesen(quellen, "weg"), "nicht_gefunden");
    await fehler(() => r.lesen(quellen, "../vase"), "params");
    await fehler(() => r.lesen(quellen, "3d-box"), "params");
    await fehler(() => r.lesen(quellen, "verweis-ordner"), "nicht_gefunden");
  });

  await test("Die mitgelieferten Plugins im Repo sind gültig und kommen per extraResources ins Paket (Linux und Windows)", async () => {
    const repo = join(import.meta.dirname, "..", "plugins");
    const l: Eintrag[] = await r.liste([{ quelle: "mitgeliefert", ordner: repo }]);
    assert.ok(l.some((e) => e.id === "vase"));
    for (const e of l) assert.equal(e.ungueltig, undefined, `${e.id}: ${e.ungueltig}`);
    const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"));
    for (const os of ["linux", "win"]) {
      const e = pkg.build[os].extraResources.find((x: { from: string }) => x.from === "plugins");
      assert.deepEqual(e, { from: "plugins", to: "plugins", filter: ["*/plugin.json", "*/plugin.js", "formwerk.d.ts"] }, os);
    }
    // main.cjs sucht sie gepackt unter <resources>/plugins – derselbe Name wie „to“
    assert.match(readFileSync(join(import.meta.dirname, "..", "electron", "main.cjs"), "utf8"), /path\.join\(process\.resourcesPath, "plugins"\)/);
  });

  await test("Ids der eingebauten Plugins sind reserviert: in der Liste vergeben, beim Installieren abgelehnt", async () => {
    const z = join(d, "eingebaut");
    ordner(z, "gehaeuse");
    const l: Eintrag[] = await r.liste([{ quelle: "nutzer", ordner: z }]);
    assert.match(l[0].ungueltig!, /gehört einem eingebauten Plugin/);
    assert.ok(r.EINGEBAUT.includes("gehaeuse") && r.EINGEBAUT.includes("scharnier"));
    assert.ok(!r.EINGEBAUT.includes("gridfinity"), "ein mitgeliefertes Zell-Plugin");
  });

  await test("Oberflächen-Module laden auch in Node (Skript-Tests kommen über import/ziehen.ts zum Regal): ohne Bündel, ohne Fehler", async () => {
    const regalTs = await import("../src/plugins/regal.ts" as string);
    assert.deepEqual(await regalTs.gebuendelteZellen(), [], "import.meta.glob gibt es in Node nicht – leeres Bündel statt TypeError");
    const ziehen = await import("../src/import/ziehen.ts" as string);
    assert.equal(typeof ziehen.ablegen, "function");
  });

  const M = enc(manifest({ id: "neu", name: "Neu", version: "1.2.0", autor: "Beispiel" }));
  const C = enc(CODE);
  await test("Paket: Wurzel oder ein Ordner, gespeichert oder gepackt; Beilagen bleiben, Fremdes fällt weg", async () => {
    const a = await r.paketLesen(paket("a.fwplugin", { "plugin.json": M, "plugin.js": C, "LIESMICH.md": enc("# Neu"), "bild.png": enc("x"), "sub/plugin.js": enc("böse") }));
    assert.equal(a.manifest.id, "neu");
    assert.deepEqual([...a.dateien.keys()].sort(), ["LIESMICH.md", "plugin.js", "plugin.json"]);
    assert.equal(a.hash, r.pruefsumme(Buffer.from(M), Buffer.from(C)));
    const b = await r.paketLesen(paket("B.FWPLUGIN", { "neu/plugin.json": [M, { level: 0 }], "neu/plugin.js": [C, { level: 0 }], "neu/": new Uint8Array() }));
    assert.equal(b.hash, a.hash, "gleicher Inhalt, gleiche Summe – egal wie gepackt");
    assert.equal(Buffer.from(b.dateien.get("plugin.js")).toString(), CODE);
  });

  await test("Paket: Zip-Fallen und Kaputtes werden abgelehnt", async () => {
    await fehler(() => r.paketLesen(join(d, "x.zip")), "params", /\.fwplugin/);
    await fehler(() => r.paketLesen(join(d, "fehlt.fwplugin")), "nicht_gefunden");
    writeFileSync(join(d, "kein.fwplugin"), "kein zip");
    await fehler(() => r.paketLesen(join(d, "kein.fwplugin")), "paket", /kein Zip/);
    await fehler(() => r.paketLesen(paket("slip.fwplugin", { "plugin.json": M, "plugin.js": C, "../../.bashrc": enc("x") })), "paket", /Ungültiger Name/);
    await fehler(() => r.paketLesen(paket("abs.fwplugin", { "plugin.json": M, "plugin.js": C, "/etc/x": enc("x") })), "paket", /Ungültiger Name/);
    await fehler(() => r.paketLesen(paket("halb.fwplugin", { "plugin.json": M })), "paket", /fehlt plugin\.js/);
    await fehler(() => r.paketLesen(paket("tief.fwplugin", { "a/b/plugin.json": M, "a/b/plugin.js": C })), "paket", /fehlt plugin\.json/);
    await fehler(() => r.paketLesen(paket("kaputt-m.fwplugin", { "plugin.json": enc("{"), "plugin.js": C })), "params", /JSON/);
    await fehler(() => r.paketLesen(paket("ziffer.fwplugin", { "plugin.json": enc(manifest({ id: "3d-box" })), "plugin.js": C })), "params", /Buchstaben/);
    // Zip-Bombe: 9 MB Nullen packen sich auf wenige KB. a) ehrlich angegebene Größe → schon vor dem Entpacken zu groß;
    // b) im Inhaltsverzeichnis klein gelogen → das Entpacken bricht an der Grenze ab (maxOutputLength), nie 9 MB im Speicher
    await fehler(() => r.paketLesen(paket("bombe.fwplugin", { "plugin.json": M, "plugin.js": new Uint8Array(r.MAX_CODE + 1024) })), "zu_gross");
    const bombe = Buffer.from(zipSync({ "plugin.json": M, "plugin.js": new Uint8Array(r.MAX_CODE + 1024) }));
    bombe.writeUInt32LE(100, zentralEintraege(bombe).get("plugin.js")! + 24);
    writeFileSync(join(d, "bombe-gelogen.fwplugin"), bombe);
    await fehler(() => r.paketLesen(join(d, "bombe-gelogen.fwplugin")), "zu_gross", /lässt sich nicht entpacken/);
    // Prüfsumme, Verschlüsselungs-Bit und Namenslänge im Inhaltsverzeichnis verdreht
    const roh = zipSync({ "plugin.json": [M, { level: 0 }], "plugin.js": [C, { level: 0 }] });
    const zentral = Buffer.from(roh).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    const crc = Buffer.from(roh);
    crc.writeUInt32LE((crc.readUInt32LE(zentral + 16) ^ 1) >>> 0, zentral + 16);
    writeFileSync(join(d, "crc.fwplugin"), crc);
    await fehler(() => r.paketLesen(join(d, "crc.fwplugin")), "paket", /Prüfsumme/);
    const versch = Buffer.from(roh);
    versch.writeUInt16LE(versch.readUInt16LE(zentral + 8) | 1, zentral + 8);
    writeFileSync(join(d, "versch.fwplugin"), versch);
    await fehler(() => r.paketLesen(join(d, "versch.fwplugin")), "paket", /verschlüsselt/);
    const lang = Buffer.from(roh);
    lang.writeUInt16LE(0xfff0, zentral + 28); // Name reicht über das Inhaltsverzeichnis hinaus
    writeFileSync(join(d, "lang.fwplugin"), lang);
    await fehler(() => r.paketLesen(join(d, "lang.fwplugin")), "paket", /Inhaltsverzeichnis/);
    symlinkSync(join(d, "a.fwplugin"), join(d, "verweis.fwplugin"));
    await fehler(() => r.paketLesen(join(d, "verweis.fwplugin")), "params", /Verweis/);
  });

  await test("Installieren: neu, schon da (datei_existiert), reservierte Id, Datei im Weg", async () => {
    const ziel = join(d, "inst");
    const p = await r.paketLesen(join(d, "a.fwplugin"));
    assert.deepEqual(await r.installieren(ziel, p), { id: "neu", ersetzt: false });
    assert.equal(readFileSync(join(ziel, "neu", "plugin.js"), "utf8"), CODE);
    assert.ok(existsSync(join(ziel, "neu", "LIESMICH.md")));
    await fehler(() => r.installieren(ziel, p), "datei_existiert");
    await fehler(() => r.installieren(ziel, p, { reserviert: ["neu"] }), "vergeben", /mitgelieferten/);
    const blockiert = join(d, "blockiert");
    mkdirSync(blockiert);
    writeFileSync(join(blockiert, "neu"), "Datei");
    await fehler(() => r.installieren(blockiert, p, { ueberschreiben: true }), "params", /etwas anderes als ein Ordner/);
    assert.deepEqual((await r.liste([{ quelle: "nutzer", ordner: ziel }])).map((e: Eintrag) => [e.id, e.autor]), [["neu", "Beispiel"]]);
  });

  await test("Ersetzen: der bisherige Ordner geht nie verloren – Papierkorb, sonst umbenannt daneben; Fehler beim Wegräumen sind keine", async () => {
    const p = await r.paketLesen(join(d, "a.fwplugin"));
    const jetzt = new Date(2026, 10, 15, 14, 3, 12);
    // a) mit Papierkorb: der ganze alte Ordner (samt .git und Notizen) wandert dorthin, unter lesbarem Namen
    const ziel = join(d, "ersetzen-a");
    await r.installieren(ziel, p);
    mkdirSync(join(ziel, "neu", ".git"));
    writeFileSync(join(ziel, "neu", "notizen.md"), "meins");
    const korb = join(d, "papierkorb");
    mkdirSync(korb);
    const weg: string[] = [];
    const wegraeumen = async (pfad: string) => {
      weg.push(pfad);
      renameSync(pfad, join(korb, `${weg.length}`));
    };
    const ra = await r.installieren(ziel, p, { ueberschreiben: true, wegraeumen, jetzt });
    assert.deepEqual(ra, { id: "neu", ersetzt: true, alterStand: { ort: join(ziel, "neu.alt-20261115-140312"), papierkorb: true } });
    assert.deepEqual(weg, [join(ziel, "neu.alt-20261115-140312")]);
    assert.equal(readFileSync(join(korb, "1", "notizen.md"), "utf8"), "meins");
    assert.ok(existsSync(join(korb, "1", ".git")));
    assert.deepEqual(readdirSync(ziel), ["neu"], "keine Zwischenordner übrig");
    assert.deepEqual(readdirSync(join(ziel, "neu")).sort(), ["LIESMICH.md", "plugin.js", "plugin.json"], "der neue Stand ist genau das Paket");
    // b) ohne Papierkorb (Test, kein Electron): umbenannt im Plugin-Ordner, die Liste übergeht ihn; zweimal in derselben Sekunde → -2
    const zb = join(d, "ersetzen-b");
    await r.installieren(zb, p);
    writeFileSync(join(zb, "neu", "notizen.md"), "eins");
    const rb = await r.installieren(zb, p, { ueberschreiben: true, jetzt });
    assert.deepEqual(rb.alterStand, { ort: join(zb, "neu.alt-20261115-140312"), papierkorb: false });
    writeFileSync(join(zb, "neu", "notizen.md"), "zwei");
    const rb2 = await r.installieren(zb, p, { ueberschreiben: true, jetzt });
    assert.equal(rb2.alterStand.ort, join(zb, "neu.alt-20261115-140312-2"));
    assert.equal(readFileSync(join(zb, "neu.alt-20261115-140312", "notizen.md"), "utf8"), "eins");
    assert.equal(readFileSync(join(zb, "neu.alt-20261115-140312-2", "notizen.md"), "utf8"), "zwei");
    assert.deepEqual((await r.liste([{ quelle: "nutzer", ordner: zb }])).map((e: Eintrag) => e.id), ["neu"]);
    // c) Papierkorb scheitert: trotzdem installiert, alter Stand bleibt sichtbar liegen
    const zc = join(d, "ersetzen-c");
    await r.installieren(zc, p);
    const rc = await r.installieren(zc, p, { ueberschreiben: true, jetzt, wegraeumen: async () => { throw new Error("kein Papierkorb"); } });
    assert.deepEqual(rc.alterStand, { ort: join(zc, "neu.alt-20261115-140312"), papierkorb: false });
    assert.ok(existsSync(join(zc, "neu.alt-20261115-140312", "plugin.js")));
  });

  await test("Aufräumen nach Abbruch: Alter über ctime, halbe neue Stände weg, alter Stand zurück an seinen Platz oder in den Papierkorb, Fremdes bleibt", async () => {
    const zo = join(d, "aufraeumen");
    ordner(zo, "neu");
    const tmp = ordner(zo, ".neu.0123456789ab.tmp");
    const alt = ordner(zo, ".neu.ba9876543210.alt");
    writeFileSync(join(alt, "notizen.md"), "meins");
    mkdirSync(join(zo, ".git"));
    ordner(zo, ".neu.zzzzzzzzzzzz.tmp"); // kein Hex → nicht unseres
    // a) Erst Minuten alt: ein Installieren, das gerade läuft – nichts geschieht. Eine alte mtime täuscht nicht: rename
    //    setzt nur die ctime (wie hier utimes), und die zählt mit
    const vorStunde = new Date(Date.now() - 3600_000);
    utimesSync(alt, vorStunde, vorStunde);
    assert.deepEqual(await r.aufraeumen(zo, null, { jetzt: new Date(Date.now() + 5 * 60_000) }), []);
    // b) 11 Minuten später: halber Stand weg, alter Stand (der Plugin-Ordner ist da) unter lesbarem Namen in den Papierkorb
    const spaeter = new Date(Date.now() + 11 * 60_000);
    const weg: string[] = [];
    const aus = await r.aufraeumen(zo, async (p: string) => void weg.push(p), { jetzt: spaeter });
    assert.equal(aus.length, 2, aus.join(" | "));
    assert.ok(!existsSync(tmp), "halber neuer Stand weg");
    assert.deepEqual(weg, [join(zo, `neu.alt-${stempel(spaeter)}`)]);
    assert.equal(readFileSync(join(weg[0], "notizen.md"), "utf8"), "meins", "der Papierkorb bekam den ganzen alten Stand");
    assert.ok(existsSync(join(zo, ".git")) && existsSync(join(zo, ".neu.zzzzzzzzzzzz.tmp")) && existsSync(join(zo, "neu", "plugin.js")), "Fremdes und das Plugin bleiben");
    // c) Abbruch zwischen den beiden Umbenennungen: der Plugin-Ordner fehlt → der bisherige Stand kommt zurück, nie in
    //    den Papierkorb; der halbe neue geht
    rmSync(join(zo, "neu"), { recursive: true });
    const alt2 = ordner(zo, ".neu.cccccccccccc.alt");
    writeFileSync(join(alt2, "notizen.md"), "zurück");
    const tmp2 = ordner(zo, ".neu.cccccccccccc.tmp");
    const aus2 = await r.aufraeumen(zo, async () => assert.fail("nicht in den Papierkorb"), { mindestAlterMs: 0 });
    assert.equal(aus2.length, 2, aus2.join(" | "));
    assert.match(aus2.join(" | "), /zurückgeholt/);
    assert.equal(readFileSync(join(zo, "neu", "notizen.md"), "utf8"), "zurück");
    assert.ok(!existsSync(tmp2) && !existsSync(alt2));
    // d) ohne Papierkorb: der alte Stand bleibt sichtbar neben den Plugins
    ordner(zo, ".neu.dddddddddddd.alt");
    const jetzt = new Date(Date.now() + 60_000);
    assert.equal((await r.aufraeumen(zo, null, { mindestAlterMs: 0, jetzt })).length, 1);
    assert.ok(existsSync(join(zo, `neu.alt-${stempel(jetzt)}`)));
    assert.deepEqual((await r.liste([{ quelle: "nutzer", ordner: zo }])).map((e: Eintrag) => e.id), ["neu"], "umbenannte alte Stände zählen nie");
    assert.deepEqual(await r.aufraeumen(join(d, "gibt-es-nicht"), null), []);
  });

  await test("An/Aus: fehlt → alle an; schalten; kaputte Datei → alle an; ungültige Id → params", async () => {
    const z = join(d, "zustand", "plugins.json");
    assert.deepEqual(await r.zustandLesen(z), { aus: [] });
    assert.deepEqual(await r.schalten(z, "vase", false), { aus: ["vase"] });
    assert.deepEqual(await r.schalten(z, "vase", false), { aus: ["vase"] }, "doppelt aus bleibt einmal");
    assert.deepEqual(await r.schalten(z, "eigen", false), { aus: ["vase", "eigen"] });
    assert.deepEqual(await r.schalten(z, "vase", true), { aus: ["eigen"] });
    assert.deepEqual(await r.zustandLesen(z), { aus: ["eigen"] });
    writeFileSync(z, "{kaputt");
    assert.deepEqual(await r.zustandLesen(z), { aus: [] });
    writeFileSync(z, JSON.stringify({ aus: ["ok", "../böse", 5, "3d-box"] }));
    assert.deepEqual(await r.zustandLesen(z), { aus: ["ok"] });
    await fehler(() => r.schalten(z, "Böse", false), "params");
    await fehler(() => r.schalten(z, "3d-box", false), "params");
    // Andere Felder der Datei (künftig „gesehen“ der Erstwahl) bleiben beim Schalten erhalten
    writeFileSync(z, JSON.stringify({ aus: ["ok"], gesehen: ["vase"] }));
    await r.schalten(z, "neu", false);
    assert.deepEqual(JSON.parse(readFileSync(z, "utf8")), { aus: ["ok", "neu"], gesehen: ["vase"] });
  });

  await test("Warten auf die Oberfläche: nur der Hauptrahmen zählt (Zellen laden laufend); geladen, gestoppt, gescheitert, zerstört, Frist; Hörer wieder weg", async () => {
    // isLoading: irgendein Rahmen lädt; isLoadingMainFrame: der Hauptrahmen
    const fenster = (haupt: boolean, irgendwer = haupt) => {
      const zustand = { haupt, irgendwer };
      const wc = Object.assign(new EventEmitter(), { isLoading: () => zustand.irgendwer, isLoadingMainFrame: () => zustand.haupt });
      return { wc, zustand, f: { isDestroyed: () => false, webContents: wc } };
    };
    const HOERER = ["did-finish-load", "did-stop-loading", "did-fail-load", "destroyed"];
    assert.equal(await r.oberflaecheBereit(fenster(false).f), true);
    assert.equal(await r.oberflaecheBereit(fenster(false, true).f), true, "Hauptrahmen fertig, eine Zelle lädt noch → geladen");
    assert.equal(await r.oberflaecheBereit({ isDestroyed: () => true, get webContents(): never { throw new Error("zerstört") } }), false);
    for (const [ereignis, args, erwartet] of [["did-finish-load", [], true], ["did-stop-loading", [], true], ["did-fail-load", [{}, -2, "x", "app://bundle/", true], false], ["destroyed", [], false]] as const) {
      const { wc, zustand, f } = fenster(true);
      let ergebnis: boolean | undefined;
      const p = r.oberflaecheBereit(f).then((x: boolean) => (ergebnis = x));
      wc.emit("did-fail-load", {}, -3, "abgebrochen", "app://zelle-vase/zelle.html", false); // eine Zelle
      wc.emit("did-stop-loading"); // der Hauptrahmen lädt noch
      await new Promise((ja) => setImmediate(ja));
      assert.equal(ergebnis, undefined, `${ereignis}: Unterrahmen und Stopp mitten im Laden zählen nicht`);
      zustand.haupt = false;
      wc.emit(ereignis, ...args);
      await p;
      assert.equal(ergebnis, erwartet, ereignis);
      for (const e of HOERER) assert.equal(wc.listenerCount(e), 0, `${e}: Hörer weg`);
    }
    // Ohne Electron-Ereignis nach der Frist: weiter ohne Meldung, nie ein Hänger
    const { wc, f } = fenster(true);
    assert.equal(await r.oberflaecheBereit(f, 20), false);
    for (const e of HOERER) assert.equal(wc.listenerCount(e), 0, `${e}: Hörer nach der Frist weg`);
    // Älteres Electron ohne isLoadingMainFrame: dann eben isLoading
    assert.equal(await r.oberflaecheBereit({ isDestroyed: () => false, webContents: Object.assign(new EventEmitter(), { isLoading: () => false }) }), true);
  });

  // ── regalAnmelden mit nachgebautem Electron ──
  type Antwort = { ok: boolean; wert?: unknown; code?: string; text?: string };
  const anmelden = (o: { mitgeliefert?: string; nutzerdaten?: string; laedt?: boolean; umgebung?: Record<string, string>; unsichtbar?: boolean; test?: boolean; heim?: string; ohneSandbox?: boolean } = {}) => {
    const handler = new Map<string, (e: unknown, ...a: unknown[]) => Promise<Antwort>>();
    const gesendet: unknown[][] = [];
    const protokoll: string[] = [];
    const wc = Object.assign(new EventEmitter(), { laedt: !!o.laedt, isLoading(): boolean { return wc.laedt; }, isLoadingMainFrame(): boolean { return wc.laedt; }, send: (...a: unknown[]) => gesendet.push(a) });
    const fenster = { zu: false, isDestroyed() { return fenster.zu; }, webContents: wc };
    const app: Record<string, unknown> = { getPath: () => o.heim ?? join(d, "home") };
    const nd = o.nutzerdaten ?? mkdtempSync(join(d, "userData-"));
    const regal = r.regalAnmelden({
      ipcMain: { handle: (k: string, f: never) => handler.set(k, f) },
      dialog: {},
      app,
      shell: { trashItem: async () => { throw new Error("im Test nie gerufen"); } },
      fenster: () => fenster,
      pruefen: (e: { eigen?: boolean }) => {
        if (!e.eigen) throw new Error("Anfrage von fremder Seite");
      },
      dialogErlauben: () => {},
      protokoll: (...t: string[]) => protokoll.push(t.join(" ")),
      TEST: o.test ?? true, // false: Normalbetrieb (mit eigenem Heimordner `heim`)
      UNSICHTBAR: o.unsichtbar ?? false,
      nutzerDatei: (x: string) => join(nd, x),
      umgebung: o.umgebung ?? {},
      mitgeliefertOrdner: o.mitgeliefert ?? mit,
      beobachten: false, // eigener Test unten
      ohneSandbox: o.ohneSandbox ?? false,
    });
    const haken = app.formwerkPlugins as { dialoge: { message: string; detail: string }[]; bestaetigung: boolean; ordner: string; sandboxDialoge: { message: string; detail: string }[]; sandboxBestaetigung: boolean };
    const rufen = (k: string, ...a: unknown[]) => handler.get(k)!({ eigen: true }, ...a);
    return { handler, gesendet, protokoll, wc, fenster, regal, haken, nd, rufen };
  };

  await test("Erstwahl: mitgelieferte Plugins, die noch nicht zur Wahl standen; die Antwort schaltet und merkt „gesehen“", async () => {
    // Zustand allein: angebotene, nicht gewählte aus; gewählte an; andere Felder und fremde Aus-Einträge bleiben
    const z = join(d, "erstwahl", "plugins.json");
    mkdirSync(join(d, "erstwahl"));
    writeFileSync(z, JSON.stringify({ aus: ["eigen", "vase"], spaeter: 1 }));
    assert.deepEqual(await r.gesehenLesen(z), []);
    assert.deepEqual(await r.erstwahlSetzen(z, ["vase", "gridfinity"], ["vase"]), { aus: ["eigen", "gridfinity"], gesehen: ["vase", "gridfinity"] });
    assert.deepEqual(JSON.parse(readFileSync(z, "utf8")), { aus: ["eigen", "gridfinity"], spaeter: 1, gesehen: ["vase", "gridfinity"] });
    assert.deepEqual(await r.gesehenLesen(z), ["vase", "gridfinity"]);
    await fehler(() => r.erstwahlSetzen(z, ["Böse"], []), "params");
    await fehler(() => r.erstwahlSetzen(z, "vase" as never, []), "params");
    // Über die IPC: im Testmodus nur mit FORMWERK_ERSTWAHL=1, nie in der Fern-Instanz
    assert.deepEqual(await anmelden().rufen("plugins-erstwahl"), { ok: true, wert: [] }, "Testmodus ohne Schalter: keine Erstwahl");
    assert.deepEqual(await anmelden({ umgebung: { FORMWERK_ERSTWAHL: "1" }, unsichtbar: true }).rufen("plugins-erstwahl"), { ok: true, wert: [] }, "Fern-Instanz: nie");
    // Normalbetrieb (Prüfung): die Liste kommt ohne Schalter – in der Fern-Instanz auch dort nie
    const normal = (await anmelden({ test: false, heim: mkdtempSync(join(d, "heim-")) }).rufen("plugins-erstwahl")) as { ok: true; wert: { id: string }[] };
    assert.deepEqual(normal.wert.map((e) => e.id), ["vase"], "Normalbetrieb: die Erstwahl kommt");
    assert.deepEqual(await anmelden({ test: false, unsichtbar: true, heim: mkdtempSync(join(d, "heim-")) }).rufen("plugins-erstwahl"), { ok: true, wert: [] }, "Fern-Instanz im Normalbetrieb: nie");
    const a = anmelden({ umgebung: { FORMWERK_ERSTWAHL: "1" } });
    const liste = (await a.rufen("plugins-erstwahl")) as { ok: true; wert: { id: string; aktiv: boolean; quelle: string }[] };
    assert.deepEqual(liste.wert.map((e) => [e.id, e.aktiv, e.quelle]), [["vase", true, "mitgeliefert"]], "nur mitgelieferte, gültige");
    assert.equal((await a.rufen("plugins-erstwahl-setzen", ["neu"], [])).code, "params", "nur mitgelieferte anbieten");
    assert.equal((await a.rufen("plugins-erstwahl-setzen", ["vase"], ["gridfinity"])).code, "params", "nur Angebotenes wählen");
    assert.deepEqual(await a.rufen("plugins-erstwahl-setzen", ["vase"], []), { ok: true, wert: { aus: ["vase"], gesehen: ["vase"] } });
    assert.deepEqual(await a.rufen("plugins-erstwahl"), { ok: true, wert: [] }, "gesehen: nicht noch einmal");
    assert.deepEqual(await a.rufen("plugins-aus"), { ok: true, wert: ["vase"] });
  });

  await test("Ohne Sandbox (--no-sandbox): die Rückfrage sagt ehrlich, dass das Betriebssystem nicht abschottet, und ein selbst geholtes Plugin braucht eine zweite Bestätigung", async () => {
    const a = anmelden({ ohneSandbox: true });
    a.haken.sandboxBestaetigung = false;
    assert.deepEqual(await a.rufen("plugin-installieren", join(d, "a.fwplugin")), { ok: true, wert: { abgebrochen: true } }, "zweite Rückfrage abgelehnt: nichts installiert");
    assert.match(a.haken.dialoge[0].detail, /ohne Sandbox des Betriebssystems/);
    assert.doesNotMatch(a.haken.dialoge[0].detail, /an deinem PC nichts/, "kein Versprechen, das ohne Sandbox nicht gilt");
    assert.equal(a.haken.sandboxDialoge.length, 1);
    assert.match(a.haken.sandboxDialoge[0].message, /ohne Abschottung durch das Betriebssystem/);
    assert.match(a.haken.sandboxDialoge[0].detail, /pacman[\s\S]*Nutzer-Namensräume/);
    assert.ok(!existsSync(join(a.nd, "Plugins", "neu")), "nichts abgelegt");
    a.haken.sandboxBestaetigung = true;
    assert.deepEqual(await a.rufen("plugin-installieren", join(d, "a.fwplugin")), { ok: true, wert: { id: "neu", ersetzt: false, name: "Neu", version: "1.2.0" } });
    // Wer schon die erste Frage verneint, sieht die zweite nicht; mit Sandbox gibt es nur die eine
    const b = anmelden({ ohneSandbox: true });
    b.haken.bestaetigung = false;
    await b.rufen("plugin-installieren", join(d, "a.fwplugin"));
    assert.equal(b.haken.sandboxDialoge.length, 0);
    const c = anmelden();
    await c.rufen("plugin-installieren", join(d, "a.fwplugin"));
    assert.equal(c.haken.sandboxDialoge.length, 0, "mit Sandbox keine zweite Rückfrage");
    assert.match(c.haken.dialoge[0].detail, /an deinem PC nichts/);
  });

  await test("Hauptprozess: IPC nur von der eigenen Seite, Rückfrage (Testhaken), Doppelklick meldet an die Oberfläche", async () => {
    const a = anmelden();
    assert.equal(a.regal.nutzerOrdner, join(a.nd, "Plugins"), "im Test nie ~/Formwerk/Plugins");
    assert.ok(!existsSync(join(d, "home", "Formwerk")));
    await assert.rejects(async () => a.handler.get("plugins-liste")!({}), /fremder Seite/);
    assert.deepEqual(((await a.rufen("plugins-liste")).wert as Eintrag[]).map((e) => e.id), ["vase"]);
    a.haken.bestaetigung = false;
    assert.deepEqual(await a.rufen("plugin-installieren", join(d, "a.fwplugin")), { ok: true, wert: { abgebrochen: true } });
    assert.match(a.haken.dialoge[0].message, /„Neu“ 1\.2\.0 installieren\?/);
    assert.match(a.haken.dialoge[0].detail, /Von Beispiel[\s\S]*abgeschottet/);
    a.haken.bestaetigung = true;
    assert.deepEqual(await a.rufen("plugin-schalten", "neu", false), { ok: true, wert: { aus: ["neu"] } });
    assert.deepEqual(await a.rufen("plugin-installieren", join(d, "a.fwplugin")), { ok: true, wert: { id: "neu", ersetzt: false, name: "Neu", version: "1.2.0" } });
    const liste = (await a.rufen("plugins-liste")).wert as Eintrag[];
    assert.deepEqual(liste.map((e) => [e.id, e.aktiv]), [["vase", true], ["neu", true]], "neu geholt ist an");
    assert.equal(((await a.rufen("plugin-lesen", "neu")).wert as { plugin: { code: string } }).plugin.code, CODE);
    paket("vase.fwplugin", { "plugin.json": enc(manifest({ id: "vase" })), "plugin.js": C });
    assert.deepEqual(await a.rufen("plugin-installieren", join(d, "vase.fwplugin")), { ok: false, code: "vergeben", text: "Die Id „vase“ gehört einem mitgelieferten Plugin – eine Kopie braucht eine eigene Id" });
    paket("gehaeuse.fwplugin", { "plugin.json": enc(manifest({ id: "gehaeuse" })), "plugin.js": C });
    assert.equal((await a.rufen("plugin-installieren", join(d, "gehaeuse.fwplugin"))).code, "vergeben", "auch die eingebauten TS-Plugins");
    // Doppelklick: relativ zum Arbeitsordner des zweiten Starts; Ersetzen mit eigener Frage, eigene Dateien genannt
    writeFileSync(join(a.regal.nutzerOrdner, "neu", "notizen.md"), "meins");
    mkdirSync(join(a.regal.nutzerOrdner, "neu", ".git"));
    await a.regal.paketOeffnen("a.fwplugin", d);
    const frage = a.haken.dialoge.at(-1)!;
    assert.match(frage.message, /ersetzen\?/);
    assert.match(frage.detail, /Installiert ist 1\.2\.0\./);
    assert.match(frage.detail, /bleibt umbenannt im Plugin-Ordner liegen/, "im Test kein Papierkorb");
    assert.match(frage.detail, /eigene Dateien \(\.git, notizen\.md\) – sie wandern mit/);
    const [kanal, antwort] = a.gesendet.at(-1) as [string, { ok: boolean; wert: { alterStand: { ort: string; papierkorb: boolean } } }];
    assert.equal(kanal, "plugin-paket");
    assert.equal(antwort.wert.alterStand.papierkorb, false);
    assert.equal(readFileSync(join(antwort.wert.alterStand.ort, "notizen.md"), "utf8"), "meins");
    await a.regal.paketOeffnen("kein.fwplugin", d);
    assert.deepEqual(a.gesendet.at(-1), ["plugin-paket", { ok: false, code: "paket", text: "Das Paket ist kein Zip" }]);
  });

  await test("Hauptprozess: nacheinander – zwei Doppelklicke auf dasselbe Paket fragen „installieren“, dann „ersetzen“; ein Fehler bricht die Kette nicht", async () => {
    const a = anmelden();
    const erste = a.regal.paketOeffnen(join(d, "a.fwplugin"));
    const zweite = a.regal.paketOeffnen(join(d, "a.fwplugin"));
    const schalten = a.rufen("plugin-schalten", "neu", false);
    await Promise.all([erste, zweite, schalten]);
    assert.deepEqual(a.haken.dialoge.map((x) => x.message), ["Plugin „Neu“ 1.2.0 installieren?", "Plugin „Neu“ 1.2.0 ersetzen?"]);
    assert.deepEqual(a.gesendet.map((g) => (g[1] as { ok: boolean; wert: { ersetzt: boolean } }).wert.ersetzt), [false, true]);
    // Schalten lief nach beiden Installationen: die Id ist aus
    assert.deepEqual(JSON.parse(readFileSync(join(a.nd, "plugins.json"), "utf8")), { aus: ["neu"] });
    await a.regal.paketOeffnen("kein.fwplugin", d);
    await a.regal.paketOeffnen(join(d, "a.fwplugin"));
    assert.equal(a.haken.dialoge.length, 3, "nach dem Fehler läuft die Kette weiter");
  });

  await test("Hauptprozess: Doppelklick vor dem Laden wartet; scheitert der Hauptrahmen, wird installiert, aber nichts gesendet", async () => {
    const a = anmelden({ laedt: true });
    const p = a.regal.paketOeffnen(join(d, "a.fwplugin"));
    await bis(() => a.wc.listenerCount("did-finish-load") > 0, "der Doppelklick hört zu (vorher räumt die Kette auf)");
    assert.equal(a.haken.dialoge.length, 0, "keine Rückfrage, solange die Oberfläche lädt");
    a.wc.laedt = false;
    a.wc.emit("did-finish-load");
    await p;
    assert.equal(a.haken.dialoge.length, 1);
    assert.equal(a.gesendet.length, 1);
    const b = anmelden({ laedt: true });
    const q = b.regal.paketOeffnen(join(d, "a.fwplugin"));
    await bis(() => b.wc.listenerCount("did-fail-load") > 0, "der Doppelklick hört zu");
    b.wc.emit("did-fail-load", {}, -6, "nicht gefunden", "app://bundle/formwerk2.html", true);
    await q;
    assert.equal(b.haken.dialoge.length, 1);
    assert.equal(b.gesendet.length, 0, "keine Oberfläche, die es hören könnte – lädt beim nächsten Start");
    assert.ok(existsSync(join(b.regal.nutzerOrdner, "neu", "plugin.js")));
    const c = anmelden({ laedt: true });
    const z = c.regal.paketOeffnen(join(d, "a.fwplugin"));
    await bis(() => c.wc.listenerCount("destroyed") > 0, "der Doppelklick hört zu");
    c.fenster.zu = true;
    c.wc.emit("destroyed");
    await z;
    assert.equal(c.haken.dialoge.length, 0, "Fenster zu: kein Dialog mehr");
  });

  await test("Hauptprozess: kaputter An/Aus-Zustand → alle an; unlesbarer Ordner der mitgelieferten → kein Abbruch; Reste werden beim Start aufgeräumt", async () => {
    const nd = mkdtempSync(join(d, "userData-"));
    mkdirSync(join(nd, "plugins.json")); // ein Ordner statt einer Datei
    mkdirSync(join(nd, "Plugins", ".alt-test"), { recursive: true });
    ordner(join(nd, "Plugins"), "neu");
    ordner(join(nd, "Plugins"), ".neu.0123456789ab.alt"); // Rest eines Absturzes (im Test ohne Mindestalter)
    const zu = join(d, "mit-zu");
    cpSync(mit, zu, { recursive: true });
    chmodSync(zu, 0o000);
    try {
      const a = anmelden({ nutzerdaten: nd, mitgeliefert: zu });
      const l = await a.rufen("plugins-liste");
      assert.equal(l.ok, true);
      assert.deepEqual((l.wert as Eintrag[]).map((e) => e.id), ["neu"], "die mitgelieferten unlesbar, die eigenen trotzdem");
      assert.ok(a.protokoll.some((z) => /plugins\.json nicht lesbar .* alle Plugins an/.test(z)), a.protokoll.join("\n"));
      assert.ok(a.protokoll.some((z) => /mitgeliefert: Ordner .* nicht lesbar/.test(z)), a.protokoll.join("\n"));
      const r2 = await a.rufen("plugin-installieren", join(d, "a.fwplugin"));
      assert.equal(r2.ok, true, "Reservierung unlesbar → trotzdem installierbar");
      assert.equal((r2.wert as { ersetzt: boolean }).ersetzt, true);
      assert.ok(a.protokoll.some((z) => /aufgeräumt: \.neu\.0123456789ab\.alt: bisheriger Stand liegt in .*neu\.alt-/.test(z)), a.protokoll.join("\n"));
      assert.ok(existsSync(join(nd, "Plugins", ".alt-test")), "Fremdes bleibt");
    } finally {
      chmodSync(zu, 0o755);
    }
  });

  await test("Hauptprozess: Entfernen nur selbst geholter (Ordner umbenannt, Aus-Liste aufgeräumt), Ordner zeigen, „Installieren …“ über den Dateidialog", async () => {
    const a = anmelden();
    assert.equal((await a.rufen("plugins-ordner")).wert, a.regal.nutzerOrdner);
    // Installieren über den Dialog: ohne gewählten Pfad abgebrochen, mit Pfad wie ein abgelegtes Paket
    assert.deepEqual(await a.rufen("plugin-paket-waehlen"), { ok: true, wert: { abgebrochen: true } });
    (a.haken as unknown as { waehlen: string }).waehlen = join(d, "a.fwplugin");
    assert.deepEqual(await a.rufen("plugin-paket-waehlen"), { ok: true, wert: { id: "neu", ersetzt: false, name: "Neu", version: "1.2.0" } });
    assert.match(a.haken.dialoge.at(-1)!.message, /installieren\?/);
    // Ordner zeigen: im Test nur gemerkt; ein Plugin muss es geben, Ids werden geprüft
    const gezeigt = (a.haken as unknown as { gezeigt: string[] }).gezeigt;
    assert.deepEqual(await a.rufen("plugin-ordner-zeigen"), { ok: true, wert: { ordner: a.regal.nutzerOrdner } });
    assert.deepEqual(await a.rufen("plugin-ordner-zeigen", "neu"), { ok: true, wert: { ordner: join(a.regal.nutzerOrdner, "neu") } });
    assert.deepEqual(gezeigt, [a.regal.nutzerOrdner, join(a.regal.nutzerOrdner, "neu")]);
    assert.equal((await a.rufen("plugin-ordner-zeigen", "../x")).code, "params");
    assert.equal((await a.rufen("plugin-ordner-zeigen", "vase")).code, "nicht_gefunden", "mitgelieferte haben keinen Ordner im Plugin-Ordner");
    // Entfernen: ausgeschaltet und mit eigenen Dateien – der Ordner bleibt (umbenannt) samt allem erhalten, die Id ist nicht mehr aus
    await a.rufen("plugin-schalten", "neu", false);
    writeFileSync(join(a.regal.nutzerOrdner, "neu", "notizen.md"), "meins");
    const r = await a.rufen("plugin-entfernen", "neu");
    assert.equal(r.ok, true, r.text);
    const alt = (r.wert as { alterStand: { ort: string; papierkorb: boolean } }).alterStand;
    assert.equal(alt.papierkorb, false, "im Test kein Papierkorb");
    assert.match(alt.ort, /neu\.alt-\d{8}-\d{6}$/);
    assert.equal(readFileSync(join(alt.ort, "notizen.md"), "utf8"), "meins");
    assert.ok(!existsSync(join(a.regal.nutzerOrdner, "neu")));
    assert.deepEqual(JSON.parse(readFileSync(join(a.nd, "plugins.json"), "utf8")).aus, []);
    assert.deepEqual(((await a.rufen("plugins-liste")).wert as Eintrag[]).map((e) => e.id), ["vase"]);
    assert.equal((await a.rufen("plugin-entfernen", "neu")).code, "nicht_gefunden");
    assert.equal((await a.rufen("plugin-entfernen", "vase")).code, "nicht_gefunden", "mitgelieferte lassen sich nur ausschalten");
    assert.equal((await a.rufen("plugin-entfernen", "Böse")).code, "params");
  });

  await test("Beobachten: gespeichert → gemeldet (nur bei neuer Prüfsumme, entprellt), kaputt → mit Grund, neu hineingelegt → neu; eigenes Schreiben nicht", async () => {
    const zb = join(d, "beobachten");
    ordner(zb, "kiste", manifest({ id: "kiste" }), "export default function (fw) {}\n");
    const gemeldet: { id: string; fehler?: string; neu?: boolean }[] = [];
    const b = r.beobachterStarten({ nutzerOrdner: zb, melden: (n: { id: string }) => gemeldet.push(n), protokoll: () => {}, entprellenMs: 30 });
    await b.bereit;
    assert.equal(gemeldet.length, 0, "der erste Stand gilt als bekannt");
    try {
      // Speichern: mehrere Schreibvorgänge kurz hintereinander → eine Meldung
      writeFileSync(join(zb, "kiste", "plugin.js"), "export default function (fw) { /* 1 */ }\n");
      writeFileSync(join(zb, "kiste", "plugin.js"), "export default function (fw) { /* 2 */ }\n");
      await bis(() => gemeldet.length >= 1, "gespeichert gemeldet");
      await new Promise((ja) => setTimeout(ja, 150));
      assert.equal(JSON.stringify(gemeldet), JSON.stringify([{ id: "kiste" }]));
      // Gleicher Inhalt noch einmal (Editor speichert ohne Änderung): nichts
      writeFileSync(join(zb, "kiste", "plugin.js"), "export default function (fw) { /* 2 */ }\n");
      await new Promise((ja) => setTimeout(ja, 150));
      assert.equal(gemeldet.length, 1);
      // Kaputtes JSON: einmal mit Grund
      writeFileSync(join(zb, "kiste", "plugin.json"), "{ kaputt");
      await bis(() => gemeldet.length >= 2, "kaputt gemeldet");
      assert.equal(gemeldet[1].id, "kiste");
      assert.match(gemeldet[1].fehler ?? "", /kein gültiges JSON/);
      writeFileSync(join(zb, "kiste", "plugin.json"), manifest({ id: "kiste" }));
      await bis(() => gemeldet.length >= 3, "wieder gut gemeldet");
      assert.deepEqual(gemeldet[2], { id: "kiste" });
      // Neuer Ordner hineingelegt: neu
      ordner(zb, "regal", manifest({ id: "regal" }));
      await bis(() => gemeldet.some((x) => x.id === "regal"), "neuer Ordner gemeldet");
      assert.deepEqual(gemeldet.find((x) => x.id === "regal"), { id: "regal", neu: true });
      // Selbst geschrieben (Installieren): gemerkt → keine Meldung
      const vorher = gemeldet.length;
      const p = await r.paketLesen(join(d, "a.fwplugin"));
      await r.installieren(zb, p);
      b.merken("neu", p.hash);
      await new Promise((ja) => setTimeout(ja, 200));
      assert.equal(gemeldet.length, vorher, "das eigene Installieren löst kein Neuladen aus");
      // Verweise und versteckte Ordner zählen nie
      symlinkSync(join(zb, "kiste"), join(zb, "verweis"));
      ordner(zb, ".versteckt");
      await new Promise((ja) => setTimeout(ja, 200));
      assert.equal(gemeldet.length, vorher);
    } finally {
      b.beenden();
    }
  });

  await test("Teilen: Zip-Schreiber – Rundlauf über den eigenen Leser und fflate, gleiche Dateien ergeben dasselbe Paket", async () => {
    const dateien = new Map([["plugin.json", Buffer.from(manifest({ id: "kiste" }))], ["plugin.js", Buffer.from(CODE)], ["LIESMICH.md", Buffer.from("# Kiste\nÜmläute ✓")]]);
    const zip = r.paketSchreiben("kiste", dateien);
    const p = r.paketAusPuffer(zip);
    assert.equal(p.manifest.id, "kiste");
    assert.deepEqual([...p.dateien.keys()].sort(), ["LIESMICH.md", "plugin.js", "plugin.json"]);
    assert.equal(p.hash, r.pruefsumme(dateien.get("plugin.json"), dateien.get("plugin.js")));
    const fremd = unzipSync(new Uint8Array(zip));
    assert.deepEqual(Object.keys(fremd).sort(), ["kiste/LIESMICH.md", "kiste/plugin.js", "kiste/plugin.json"]);
    assert.equal(Buffer.from(fremd["kiste/LIESMICH.md"]).toString(), "# Kiste\nÜmläute ✓");
    assert.ok(r.paketSchreiben("kiste", dateien).equals(zip), "gleiche Dateien, gleiches Paket");
  });

  await test("Ids aus Namen: klein, Umlaute ausgeschrieben, nie „--“ oder „-<Ziffer>“, vergeben → -b, -c …", () => {
    const v = new Set(["kiste", "kiste-b"]);
    assert.equal(r.idAusName("Meine Kiste 2", v), "meine-kiste2");
    assert.equal(r.idAusName("Größe & Maß", v), "groesse-mass");
    assert.equal(r.idAusName("Kiste", v), "kiste-c");
    assert.equal(r.idAusName("123 Box", v), "box");
    assert.equal(r.idAusName("—", v), "plugin");
    for (const n of ["a--b", "Box-2-Halter", "x".repeat(100), "Ünïcödé"]) assert.ok(r.idGut(r.idAusName(n, v)), n);
    // Prüfung: höchstens 32 Zeichen (+ „-b“ …), damit „erzeuger.<id>.<art>“ in 64 Zeichen passt
    assert.equal(r.idAusName("x".repeat(100), v), "x".repeat(32));
    assert.equal(r.idAusName("x".repeat(100), new Set(["x".repeat(32)])), `${"x".repeat(32)}-b`);
  });

  await test("Hauptprozess: Neues Plugin aus der Vorlage, Kopie zum Ändern, Teilen … (Testhaken), Code zeigen; Typen neben den Plugins", async () => {
    writeFileSync(join(mit, "formwerk.d.ts"), "export interface Formwerk { api: 1 }\n");
    const a = anmelden();
    const neu = await a.rufen("plugin-neu", "Meine Kiste");
    assert.equal(neu.ok, true, neu.text);
    assert.deepEqual(neu.wert, { id: "meine-kiste", name: "Meine Kiste", version: "0.1.0", ordner: join(a.regal.nutzerOrdner, "meine-kiste") });
    const code = readFileSync(join(a.regal.nutzerOrdner, "meine-kiste", "plugin.js"), "utf8");
    assert.match(code, /^\/\/ @ts-check/);
    assert.match(code, /name: "Meine Kiste",/);
    assert.ok(!code.includes("__NAME__") && !code.includes("__BESCHREIBUNG__"));
    assert.equal(readFileSync(join(a.regal.nutzerOrdner, "formwerk.d.ts"), "utf8"), "export interface Formwerk { api: 1 }\n");
    assert.equal(((await a.rufen("plugin-neu", "Meine Kiste")).wert as { id: string }).id, "meine-kiste-b", "vergeben → -b");
    for (const schlecht of ["", "  ", "a\nb", "x".repeat(81)]) assert.equal((await a.rufen("plugin-neu", schlecht)).code, "params", JSON.stringify(schlecht));
    // Kopie eines mitgelieferten: eigene Id, „(Kopie)“, Code unverändert
    const kopie = await a.rufen("plugin-kopieren", "vase");
    assert.equal(kopie.ok, true, kopie.text);
    assert.deepEqual(kopie.wert, { id: "vase-kopie", name: "Probe (Kopie)", version: "1.0.0", ordner: join(a.regal.nutzerOrdner, "vase-kopie") });
    assert.equal(readFileSync(join(a.regal.nutzerOrdner, "vase-kopie", "plugin.js"), "utf8"), CODE);
    assert.equal((await a.rufen("plugin-kopieren", "gibt-es-nicht")).code, "nicht_gefunden");
    // Teilen: abgebrochen ohne Ziel; mit Ziel ein gültiges Paket (Endung ergänzt)
    assert.deepEqual(await a.rufen("plugin-teilen", "meine-kiste"), { ok: true, wert: { abgebrochen: true } });
    (a.haken as unknown as { speichern: string }).speichern = join(d, "geteilt");
    const t = await a.rufen("plugin-teilen", "meine-kiste");
    assert.equal(t.ok, true, t.text);
    assert.equal((t.wert as { datei: string }).datei, join(d, "geteilt.fwplugin"));
    assert.equal((await r.paketLesen(join(d, "geteilt.fwplugin"))).manifest.name, "Meine Kiste");
    // Prüfung: die ergänzte Endung ersetzt keine vorhandene Datei still (die Rückfrage galt dem Namen ohne Endung)
    assert.equal((await a.rufen("plugin-teilen", "meine-kiste")).code, "datei_existiert");
    (a.haken as unknown as { speichern: string }).speichern = join(d, "geteilt.fwplugin");
    assert.equal((await a.rufen("plugin-teilen", "meine-kiste")).ok, true, "mit Endung gewählt: der Dialog hat gefragt");
    assert.equal((await a.rufen("plugin-teilen", "vase")).code, "nicht_gefunden", "nur selbst geholte");
    // Code zeigen: plugin.js im Dateimanager (im Test gemerkt)
    assert.deepEqual(await a.rufen("plugin-code-zeigen", "meine-kiste"), { ok: true, wert: { datei: join(a.regal.nutzerOrdner, "meine-kiste", "plugin.js") } });
    assert.deepEqual((a.haken as unknown as { gezeigt: string[] }).gezeigt.at(-1), join(a.regal.nutzerOrdner, "meine-kiste", "plugin.js"));
    assert.equal((await a.rufen("plugin-code-zeigen", "vase")).code, "nicht_gefunden");
    // Prüfung: „$&“ und Platzhalter im Namen bleiben Text (ein Durchgang mit Ersatzfunktion)
    const knifflig = "Kiste $& __BESCHREIBUNG__ $1";
    const k = await a.rufen("plugin-neu", knifflig);
    assert.equal(k.ok, true, k.text);
    const kcode = readFileSync(join(a.regal.nutzerOrdner, (k.wert as { id: string }).id, "plugin.js"), "utf8");
    assert.ok(kcode.includes(`name: ${JSON.stringify(knifflig)},`), "Name wörtlich");
    assert.ok(kcode.includes(`beschreibung: ${JSON.stringify(`${knifflig} – mein Plugin`)}`), "Beschreibung wörtlich, nicht doppelt ersetzt");
    // Prüfung: ein Ordner, dessen Name nur an den Id-Regeln scheitert (steht als „kaputt“ im Regal), lässt sich
    // zeigen und entfernen; Pfade bleiben gesperrt
    mkdirSync(join(a.regal.nutzerOrdner, "kiste--alt"));
    writeFileSync(join(a.regal.nutzerOrdner, "kiste--alt", "plugin.js"), "export default () => {};\n");
    assert.equal((await a.rufen("plugin-ordner-zeigen", "kiste--alt")).ok, true);
    assert.equal((await a.rufen("plugin-code-zeigen", "kiste--alt")).ok, true);
    assert.equal((await a.rufen("plugin-entfernen", "kiste--alt")).ok, true);
    assert.ok(!existsSync(join(a.regal.nutzerOrdner, "kiste--alt")));
    for (const pfad of ["../x", "a/b", ".."]) assert.equal((await a.rufen("plugin-entfernen", pfad)).code, "params", pfad);
    rmSync(join(mit, "formwerk.d.ts"));
  });

  await test("argv: .fwplugin wie Projekte (gepackt, Entwicklung, file://), alle Pakete in Reihenfolge, Projekt getrennt", () => {
    assert.deepEqual(s.pluginsAusArgv(["/opt/Formwerk/formwerk", "/x/a.fwplugin"], { gepackt: true }), ["/x/a.fwplugin"]);
    assert.deepEqual(s.pluginsAusArgv(["/x/electron", ".", "file:///x/B.FWPLUGIN"], { gepackt: false }), ["/x/B.FWPLUGIN"]);
    assert.deepEqual(s.pluginsAusArgv(["/opt/Formwerk/formwerk", "/x/teil.3mf"], { gepackt: true }), []);
    assert.deepEqual(s.pluginsAusArgv(["/opt/Formwerk/formwerk", "/x/a.fwplugin", "--x", "/x/b.fwplugin", "/x/a.fwplugin"], { gepackt: true }), ["/x/a.fwplugin", "/x/b.fwplugin"], "mehrere markiert: alle, doppelte einmal");
    assert.deepEqual(s.pluginsAusArgv(null), []);
    assert.equal(s.projektAusArgv(["/opt/Formwerk/formwerk", "/x/teil.3mf", "/x/a.fwplugin"], { gepackt: true }), "/x/teil.3mf");
  });
} finally {
  for (const z of ["zu", "mit-zu"]) if (existsSync(join(d, z))) chmodSync(join(d, z), 0o755);
  rmSync(d, { recursive: true, force: true });
}
console.log(`plugin-regal: ${n} Tests grün`);
