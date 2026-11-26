// Atomares Schreiben (electron/atomar.cjs): Inhalt und Rechte, Fehler an jeder Stelle (voller
// Datenträger, Schreibfehler, keine Rechte) über ein nachgebautes fs/promises, Ordner anlegen und nachträglich
// bestätigen (auch über mehrere Aufrufe und Verweise; ein hängender Ordner anderswo hält nichts auf), exklusives
// Einsetzen ohne harte Links (auch gleichzeitig, über Verweise auf denselben Ordner und „..“ dahinter), Aufräumen
// verwaister Temp-Dateien (wer schreibt, steht im Namen: Prozessnummer, Herkunft,
// Systemstart, Start-Takte – ohne Uhr; fremde Herkunft bleibt immer) – und
// der Absturz selbst: ein Kindprozess speichert in einer Schleife abwechselnd zwei große Inhalte, der Test tötet ihn
// mit kill -9 zu Zeitpunkten aus einem festen Startwert; danach ist das Ziel jedes Mal vollständig der eine oder der
// andere Inhalt. Die Gegenprobe läuft mit: derselbe Abbruch-Test gegen direktes writeFileSync findet einen kaputten Stand.
// Dazu die Sitzungsablage (electron/sitzung.cjs) unter kill -9: Autosave, Beiseitelegen, Verwerfen und Wiederherstellen
// in zufälliger Folge – keine Sicherung, über die nicht entschieden ist, geht verloren oder liegt halb da – und ohne
// Absturz: Lesefehler löschen nichts, Ordner-Verschiebungen werden durchgeschrieben, eine veraltete Marke schreibt nichts,
// eine Entscheidung nach ihrer Frist ändert nichts. Und ein wirklich voller Datenträger: ein tmpfs von 1 MiB in eigenen
// Namensräumen (Linux, unshare ohne besondere Rechte) – der Kernel meldet ENOSPC mitten im Schreiben.
// Sollwerte stehen hier (Prüfsummen der beiden Inhalte, Rechte aus der umask, Reihenfolge der Schritte), nicht in atomar.cjs.
// Grenze dieser Tests: kill -9 beendet nur den Prozess – Kernel und Seitencache laufen weiter, und was er geschrieben
// hat, landet trotzdem auf der Platte. Einen Stromausfall stellt das nicht nach. Dass jedes Durchschreiben (fsync von
// Datei und Ordner) an der richtigen Stelle steht, prüfen die Reihenfolge- und Fehlertests über das nachgebaute
// fs/promises; ob der Datenträger es einhält, prüft hier nichts. Die Temp-Ordner liegen unter TMPDIR (oft tmpfs) – für
// einen Lauf auf echter Platte TMPDIR auf einen Ordner dort setzen.
//   node scripts/atomar-test.mjs
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import fsp from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const atomar = require("../electron/atomar.cjs");
const { sitzungsAblage } = require("../electron/sitzung.cjs");
const K = fs.constants;

// Die beiden Inhalte des Absturz-Tests: verschieden lang, jeder aus einem einzigen Byte – ein gemischter Stand fällt
// an Länge und Prüfsumme auf und lässt sich in Worten beschreiben
const INHALT_A = Buffer.alloc(3 * 1024 * 1024 + 17, 0x41);
const INHALT_B = Buffer.alloc(5 * 1024 * 1024 + 3, 0x42);

// Eine Sicherung der Sitzungsablage im Absturz-Test: ihre Kennung in der ersten Zeile, dann 256 KiB aus ihr – eine
// halbe oder gemischte Datei ist nie gleich sicherung(Kennung)
const sicherung = (id) => Buffer.concat([Buffer.from(`${id}\n`), Buffer.alloc(256 * 1024, id), Buffer.from(`\nENDE ${id}`)]);
const kennungVon = (daten) => Buffer.from(daten.subarray(0, Math.max(0, daten.indexOf(10)))).toString();

// ── Kindprozess „Sitzung“: node scripts/atomar-test.mjs --kind sitzung <nutzerordner> <journal> <art> ──
// Wie eine Oberfläche: melden (Liegengebliebenes wird beiseitegelegt), dann Autosave, „alles gespeichert“, Verwerfen
// oder Wiederherstellen der angebotenen Sicherung. Jeder Vorgang steht vorher und nachher im Journal (appendFileSync
// übersteht kill -9) – daraus weiß der Test, was da sein muss.
// Welche Vorgangsart getroffen wird, steht je Lauf fest (<art>): das Kind bereitet alles Nötige vor (ohne dass der Test
// töten darf), schreibt dann „will <art>“ ins Journal, meldet „bereit“ und wiederholt genau diesen Vorgang (mit dem, was
// er jedes Mal braucht) bis zum Abschuss. Der Test tötet erst nach „bereit“ – nur der Zeitpunkt innerhalb des Vorgangs
// streut, nicht die Art.
const VORGANGSARTEN = ["schreiben", "loeschen", "verwerfen", "wiederherstellen", "melden"];
if (process.argv[2] === "--kind" && process.argv[3] === "sitzung") {
  const [nutzer, journal, ziel] = process.argv.slice(4);
  assert.ok(VORGANGSARTEN.includes(ziel), `unbekannte Vorgangsart ${ziel}`);
  const merke = (zeile) => fs.appendFileSync(journal, `${zeile}\n`);
  const ablage = sitzungsAblage({ ordner: nutzer });
  let nummer = 0;
  let marke = 0;
  let angebot = null;
  let bereit = false;
  // Vermerk „will …“; vor dem ersten Vorgang der Zielart darf der Test töten
  const will = (art, id = "") => {
    merke(`will ${art} ${id}`.trimEnd());
    if (art === ziel && !bereit) {
      bereit = true;
      fs.writeSync(1, "bereit\n");
    }
  };
  const melden = async () => {
    will("melden");
    ({ marke, angebot } = await ablage.lesen());
    merke("fertig melden");
  };
  const schreiben = async () => {
    const id = `s${process.pid}n${nummer++}`;
    will("schreiben", id);
    await ablage.schreiben(sicherung(id), JSON.stringify({ name: id, pfad: null, zeit: new Date().toISOString(), objekte: 1 }), marke);
    merke(`fertig schreiben ${id}`);
  };
  const loeschen = async () => {
    will("loeschen");
    await ablage.loeschen(marke);
    merke("fertig loeschen");
  };
  const entscheiden = async (wahl) => {
    const id = kennungVon(angebot.daten);
    will(wahl, id);
    ({ marke, angebot } = await ablage.entscheiden(angebot.kennung, wahl));
    merke(`fertig ${wahl} ${id}`);
  };
  // Es muss etwas zum Entscheiden da sein: ein Autosave, der beim nächsten Melden zur wartenden Sicherung wird
  const angebotSichern = async () => {
    if (angebot) return;
    await schreiben();
    await melden();
  };
  await melden(); // gehört das zur Zielart (melden), beginnt der Abschuss hier: im Beiseitelegen dessen, was die Vorige liegen ließ
  for (;;) {
    if (ziel === "schreiben") await schreiben();
    else if (ziel === "loeschen") {
      await schreiben();
      await loeschen();
    } else if (ziel === "melden") {
      await schreiben();
      await melden();
    } else {
      await angebotSichern();
      await entscheiden(ziel);
    }
  }
}

// ── Kindprozess „voll“: node scripts/atomar-test.mjs --kind voll <ordner> ─────────────────────────────────────────────
// Läuft in eigenen Namensräumen; <ordner> ist dort ein tmpfs von 1 MiB, das nur dieser Prozess sieht. Schreibt, bis der
// Datenträger wirklich voll ist (ENOSPC vom Kernel), und meldet als eine Zeile JSON, was danach daliegt – nach dem Ende
// des Prozesses ist das tmpfs samt Inhalt weg.
if (process.argv[2] === "--kind" && process.argv[3] === "voll") {
  const o = process.argv[4];
  const aus = {};
  const reste = (d) => fs.readdirSync(d).filter((x) => /^\.formwerk-.*\.tmp$/.test(x));
  const fehlerVon = (p, ziel) => p.then(() => null, async (e) => ({ code: e?.code ?? null, ersetzt: e?.atomar?.ersetzt ?? null, meldung: await atomar.schreibMeldung(ziel, e) }));
  // Überschreiben: vorher 300 KiB, neu 2 MiB – passt nicht mehr
  const ziel = path.join(o, "projekt.3mf");
  const alt = Buffer.alloc(300 * 1024, 0x41);
  await atomar.atomarSchreiben(ziel, alt);
  const inode = fs.statSync(ziel).ino;
  aus.ueberschreiben = await fehlerVon(atomar.atomarSchreiben(ziel, Buffer.alloc(2 * 1024 * 1024, 0x42)), ziel);
  aus.zielUnveraendert = fs.readFileSync(ziel).equals(alt) && fs.statSync(ziel).ino === inode;
  aus.resteNachUeberschreiben = reste(o);
  // Neue Datei: es entsteht nichts
  const neu = path.join(o, "neu.3mf");
  aus.neu = await fehlerVon(atomar.atomarSchreiben(neu, Buffer.alloc(2 * 1024 * 1024, 0x43)), neu);
  aus.neuDa = fs.existsSync(neu);
  aus.resteNachNeu = reste(o);
  // Autosave der Sitzungsablage: der vorige bleibt ganz, Projekt und Angaben
  fs.rmSync(ziel);
  const nutzer = path.join(o, "nutzer");
  fs.mkdirSync(nutzer);
  const ablage = sitzungsAblage({ ordner: nutzer });
  const { marke } = await ablage.lesen();
  const gut = Buffer.alloc(200 * 1024, 0x44);
  const info = JSON.stringify({ name: "gut", pfad: null, zeit: "2026-11-23T00:00:00.000Z", objekte: 1 });
  await ablage.schreiben(gut, info, marke);
  const laufend = path.join(nutzer, "autosave");
  aus.autosave = await fehlerVon(ablage.schreiben(Buffer.alloc(2 * 1024 * 1024, 0x45), JSON.stringify({ name: "neu" }), marke), path.join(laufend, "projekt.3mf"));
  const lies = (datei, kodierung) => {
    try {
      return fs.readFileSync(path.join(laufend, datei), kodierung);
    } catch {
      return null; // fehlt: dann ist der Autosave eben nicht mehr ganz
    }
  };
  aus.autosaveGanz = lies("projekt.3mf")?.equals(gut) === true && lies("info.json", "utf8") === info;
  aus.autosaveDateien = fs.readdirSync(laufend).sort();
  // Nichts Halbes belegt den Datenträger: was vorher passte, passt danach wieder
  aus.danach = await fehlerVon(atomar.atomarSchreiben(path.join(o, "klein.3mf"), Buffer.alloc(300 * 1024, 0x46)), path.join(o, "klein.3mf"));
  fs.writeSync(1, `${JSON.stringify(aus)}\n`);
  process.exit(0);
}

// ── Kindprozess des Absturz-Tests: node scripts/atomar-test.mjs --kind <atomar|direkt> <ziel> ──────────────────────
if (process.argv[2] === "--kind") {
  const [art, ziel] = process.argv.slice(3);
  for (let i = 0; ; i++) {
    const inhalt = i % 2 ? INHALT_B : INHALT_A;
    if (art === "atomar") await atomar.atomarSchreiben(ziel, inhalt);
    else fs.writeFileSync(ziel, inhalt);
    if (i === 0) fs.writeSync(1, "bereit\n"); // das Ziel gibt es jetzt – ab hier darf der Test töten
  }
}

let n = 0;
// --nur=<Teil des Testnamens>: nur diese Fälle (einen einzelnen Fall nachprüfen)
const nur = process.argv.find((a) => a.startsWith("--nur="))?.slice(6);
const test = async (name, f) => {
  if (nur && !name.includes(nur)) return;
  const t0 = performance.now();
  await f();
  n++;
  console.log(`✓ ${name} (${(performance.now() - t0).toFixed(0)} ms)`);
};
const ordner = [];
process.on("exit", () => {
  for (const o of ordner) fs.rmSync(o, { recursive: true, force: true });
});
const neuerOrdner = () => {
  const o = fs.mkdtempSync(path.join(tmpdir(), "formwerk-atomar-"));
  ordner.push(o);
  return o;
};
const rechte = (p) => fs.statSync(p).mode & 0o777;
const UMASK = process.umask();
const sha = (d) => createHash("sha256").update(d).digest("hex");
const TOT = 2 ** 22 + 7; // über pid_max: diesen Prozess gibt es nie
// Wer eine Temp-Datei angelegt hat, steht in ihrem Namen: .formwerk-<pid>-<Herkunft>-<Systemstart>-<Start-Takte>-<12 Hex>.tmp.
// Die Sollwerte hier selbst gelesen: Herkunft = die ersten 8 Hex von sha256("<Maschinenkennung>\n<PID-Namensraum>")
// (Maschinenkennung aus /etc/machine-id, sonst /var/lib/dbus/machine-id; PID-Namensraum wie readlink /proc/self/ns/pid),
// Systemstart = die ersten 8 Hex der boot_id, Start-Takte = Feld 22 von /proc/<pid>/stat (gezählt nach der letzten „)“
// – der Prozessname darf Klammern enthalten). Jeder Lesefehler zählt einzeln als „nicht da“: eine unlesbare zweite
// Maschinenkennung, ein gesperrter PID-Namensraum oder ein Rechner ohne /proc brechen den Test nicht ab
const LINUX = process.platform === "linux";
const lies = (f) => {
  try {
    return f();
  } catch {
    return null;
  }
};
const BOOT = LINUX ? lies(() => fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim().replace(/-/g, "").slice(0, 8)) : null;
const ANDERER_BOOT = BOOT === "00000000" ? "11111111" : "00000000";
const takteVon = (pid) => {
  const s = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
  return s.slice(s.lastIndexOf(")") + 2).split(" ")[19];
};
const EIGENE_TAKTE = LINUX ? lies(() => takteVon(process.pid)) : null;
const plusEins = (takte) => String(BigInt(takte) + 1n);
const herkunftVon = (maschine, namensraum) => sha(`${maschine}\n${namensraum}`).slice(0, 8);
// die erste gültige Kennung – die zweite Datei wird nur gelesen, wenn die erste fehlt, unlesbar oder keine ist
const ersteKennung = (pfade) => {
  for (const p of pfade) {
    const id = lies(() => fs.readFileSync(p, "utf8").trim());
    if (/^[0-9a-f]{32}$/.test(id)) return id;
  }
  return null;
};
const MASCHINE = LINUX ? ersteKennung(["/etc/machine-id", "/var/lib/dbus/machine-id"]) : null;
const NAMENSRAUM = LINUX ? lies(() => fs.readlinkSync("/proc/self/ns/pid")) : null;
// null, wenn sich etwas davon nicht lesen lässt (wie kennungLesen): dann ältere Namen
const HERKUNFT = MASCHINE && NAMENSRAUM && BOOT && EIGENE_TAKTE ? herkunftVon(MASCHINE, NAMENSRAUM) : null;
const ANDERE_HERKUNFT = HERKUNFT === "ffffffff" ? "eeeeeeee" : "ffffffff";
const restName = (pid, hex = "0123456789ab", { herkunft = HERKUNFT, boot = BOOT, takte = pid === process.pid ? EIGENE_TAKTE : "1" } = {}) => `.formwerk-${pid}-${herkunft}-${boot}-${takte}-${hex}.tmp`;
// Älteres Muster (nur die Prozessnummer) – so schrieben frühere Formwerk-Versionen
const altName = (pid, hex = "0123456789ab") => `.formwerk-${pid}-${hex}.tmp`;
// Ein lebender fremder Prozess und seine Start-Takte
async function fremdStarten() {
  const kind = spawn(process.execPath, ["-e", "setTimeout(() => {}, 600000)"], { stdio: "ignore" });
  await new Promise((ok) => kind.once("spawn", ok));
  return { kind, pid: kind.pid, takte: takteVon(kind.pid) };
}
const temps = (o) => fs.readdirSync(o).filter((x) => /^\.formwerk-.*\.tmp$/.test(x));
const fehlerMit = (code) => (e) => e?.code === code;

// ── Nachgebautes fs/promises: reicht alles an das echte durch, merkt die Reihenfolge und wirft an einer Stelle ──────
// Stellen: anlegen · schreiben (die halbe Datei steht schon) · fsync · schliessen · umbenennen · link · ordnerOeffnen ·
// ordnerFsync · mkdir. `stelle` ist eine Stelle (mit `code`) oder mehrere: { link: "EPERM", umbenennen: "EIO" }.
// o.vorher(stelle, args): läuft vor jedem dieser Schritte (beobachten, was zu dem Zeitpunkt auf der Platte liegt; wirft
// es, scheitert der Schritt damit) – args[0] ist der Pfad, bei fsync und ordnerFsync der der geöffneten Datei
// o.lstat(pfad, echt) · o.readFile(pfad, echt, ...rest): eigene Antworten (ältere ctime, nicht lesbares /proc)
function attrappe(stelle = null, code = "EIO", o = {}) {
  const schritte = [];
  const ordner = []; // welche Ordner zum Durchschreiben geöffnet wurden
  const fehler = typeof stelle === "string" ? { [stelle]: code } : (stelle ?? {});
  const wirf = (wo, args = []) => {
    o.vorher?.(wo, args);
    if (Object.hasOwn(fehler, wo)) throw Object.assign(new Error(`${fehler[wo]}: nachgestellt (${wo})`), { code: fehler[wo] });
  };
  const nachbau = {
    async open(p, flags, modus) {
      const istOrdner = typeof flags === "number" && (flags & K.O_DIRECTORY) !== 0;
      wirf(istOrdner ? "ordnerOeffnen" : "anlegen", [p]);
      const h = await fsp.open(p, flags, modus);
      schritte.push(istOrdner ? "ordnerOeffnen" : "anlegen");
      if (istOrdner) ordner.push(p);
      return {
        async writeFile(d) {
          if (stelle === "schreiben") {
            const b = Buffer.from(d);
            await h.writeFile(b.subarray(0, b.length >> 1)); // wie ein voller Datenträger: ein Teil steht schon
            wirf("schreiben");
          }
          await h.writeFile(d);
          schritte.push("schreiben");
        },
        chmod: (m) => h.chmod(m),
        stat: () => h.stat(),
        async sync() {
          wirf(istOrdner ? "ordnerFsync" : "fsync", [p]);
          await h.sync();
          schritte.push(istOrdner ? "ordnerFsync" : "fsync");
        },
        async close() {
          await h.close();
          if (!istOrdner) wirf("schliessen");
          schritte.push(istOrdner ? "ordnerZu" : "schliessen");
        },
      };
    },
    async rename(a, b) {
      wirf("umbenennen", [a, b]);
      await fsp.rename(a, b);
      schritte.push("umbenennen");
    },
    async link(a, b) {
      wirf("link", [a, b]);
      await fsp.link(a, b);
      schritte.push("link");
    },
    async mkdir(p, m) {
      wirf("mkdir", [p]);
      const neu = await fsp.mkdir(p, m);
      schritte.push("mkdir");
      return neu;
    },
    unlink: (p) => fsp.unlink(p),
    lstat: (p) => (o.lstat ? o.lstat(p, fsp.lstat) : fsp.lstat(p)),
    stat: (p) => fsp.stat(p),
    realpath: (p) => fsp.realpath(p),
    readdir: (p) => fsp.readdir(p),
    rmdir: (p) => fsp.rmdir(p),
    readFile: (p, ...rest) => (o.readFile ? o.readFile(p, fsp.readFile, ...rest) : fsp.readFile(p, ...rest)),
  };
  return { schritte, ordner, ...atomar.mitFs(nachbau) };
}
// Für die Dauer von f verhält sich das echte fs/promises an einzelnen Stellen anders (sitzung.cjs und die Vorgabe von
// atomar.cjs rufen es über dasselbe Modulobjekt) – { name: (echt) => ersatz }
async function mitFsp(ersatz, f) {
  const echt = {};
  for (const [name, bau] of Object.entries(ersatz)) {
    echt[name] = fsp[name];
    fsp[name] = bau(echt[name]);
  }
  try {
    return await f();
  } finally {
    Object.assign(fsp, echt);
  }
}
const fsFehler = (code) => Object.assign(new Error(`${code}: nachgestellt`), { code });
// Stats mit anderer ctime und mtime (Methoden wie isFile bleiben) – wie nach einem Sprung der Uhr
const mitZeiten = (st, ms) => Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ctimeMs: ms, mtimeMs: ms });
// Bis es den Prozess nicht mehr gibt (nach dem exit-Ereignis ist er abgeholt, die Nummer frei)
async function bisTot(pid) {
  for (let i = 0; i < 200; i++) {
    try {
      process.kill(pid, 0);
    } catch (e) {
      if (e?.code === "ESRCH") return;
    }
    await new Promise((ok) => setTimeout(ok, 10));
  }
  assert.fail(`Prozess ${pid} lebt noch`);
}

// ── Inhalt und Rechte ────────────────────────────────────────────────────────────────────────────────────────────
await test("Inhalt: Buffer, Uint8Array und Text landen bitgleich im Ziel; Ersetzen tauscht die Datei (neuer Inode), keine Temp-Reste", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "teil.3mf");
  const bytes = Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * 31 + 7) % 256));
  await atomar.atomarSchreiben(ziel, bytes);
  assert.ok(fs.readFileSync(ziel).equals(bytes));
  const vorher = fs.statSync(ziel).ino;
  await atomar.atomarSchreiben(ziel, new Uint8Array([1, 2, 3, 0, 255]));
  assert.deepEqual([...fs.readFileSync(ziel)], [1, 2, 3, 0, 255]);
  assert.notEqual(fs.statSync(ziel).ino, vorher, "ersetzt wird per rename, nicht durch Überschreiben an Ort und Stelle");
  await atomar.atomarSchreiben(ziel, "Grüße – ✓");
  assert.equal(fs.readFileSync(ziel, "utf8"), "Grüße – ✓");
  await atomar.atomarSchreiben(ziel, "");
  assert.equal(fs.statSync(ziel).size, 0, "auch leer ist ein vollständiger Inhalt");
  assert.deepEqual(fs.readdirSync(o), ["teil.3mf"]);
  // Dateiname an der Grenze (255 Byte): der Temp-Name hängt nicht am Zielnamen
  const lang = path.join(o, `${"ä".repeat(125)}.3mf`);
  assert.equal(Buffer.byteLength(path.basename(lang)), 254);
  await atomar.atomarSchreiben(lang, "x");
  assert.equal(fs.readFileSync(lang, "utf8"), "x");
});

await test("Rechte: neue Datei 0666 bzw. o.modus nach umask; eine ersetzte Datei behält ihre Rechte genau; rechteErhalten: false nimmt o.modus", async () => {
  const o = neuerOrdner();
  const neu = path.join(o, "neu.3mf");
  await atomar.atomarSchreiben(neu, "a");
  assert.equal(rechte(neu), 0o666 & ~UMASK);
  const eng = path.join(o, "eng.json");
  await atomar.atomarSchreiben(eng, "a", { modus: 0o640 });
  assert.equal(rechte(eng), 0o640 & ~UMASK);
  // privat bleibt privat – und offener als die umask bleibt offener (open() allein zöge die umask ab)
  for (const m of [0o600, 0o664, 0o444]) {
    const p = path.join(o, `r${m.toString(8)}.3mf`);
    fs.writeFileSync(p, "alt");
    fs.chmodSync(p, m);
    await atomar.atomarSchreiben(p, "neu");
    assert.equal(rechte(p), m, `0${m.toString(8)}`);
    assert.equal(fs.readFileSync(p, "utf8"), "neu");
  }
  const zurueck = path.join(o, "zurueck.3mf");
  fs.writeFileSync(zurueck, "alt");
  fs.chmodSync(zurueck, 0o600);
  await atomar.atomarSchreiben(zurueck, "neu", { rechteErhalten: false, modus: 0o644 });
  assert.equal(rechte(zurueck), 0o644 & ~UMASK);
});

await test("Verweis als Ziel: ersetzt wird der Verweis selbst – die Datei dahinter bleibt unberührt", async () => {
  const o = neuerOrdner();
  const dahinter = path.join(o, "dahinter.txt");
  fs.writeFileSync(dahinter, "unberührt");
  const ziel = path.join(o, "teil.3mf");
  fs.symlinkSync(dahinter, ziel);
  await atomar.atomarSchreiben(ziel, "neu");
  assert.equal(fs.lstatSync(ziel).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(ziel, "utf8"), "neu");
  assert.equal(fs.readFileSync(dahinter, "utf8"), "unberührt");
});

await test("Temp-Name schon vergeben (zufällig gleich): die Temp-Datei wird exklusiv angelegt – die fremde Datei unter dem Namen wird weder geöffnet noch zum Ziel, das Schreiben nimmt einen neuen Namen", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "teil.3mf");
  let fremd = null;
  // Vor dem ersten exklusiven Anlegen liegt unter genau diesem Namen schon eine Datei (die Zufallszahl kam doppelt vor)
  await mitFsp(
    {
      open: (echt) => async (p, flags, ...rest) => {
        if (!fremd && typeof flags === "number" && (flags & K.O_EXCL) !== 0) {
          fs.writeFileSync(p, "fremde Datei unter dem Temp-Namen");
          fremd = { pfad: p, ino: fs.statSync(p).ino };
        }
        return echt(p, flags, ...rest);
      },
    },
    () => atomar.atomarSchreiben(ziel, "neuer Inhalt"),
  );
  assert.ok(fremd, "kein exklusives Anlegen beobachtet");
  assert.equal(fs.readFileSync(ziel, "utf8"), "neuer Inhalt");
  assert.notEqual(fs.statSync(ziel).ino, fremd.ino, "die fremde Datei wurde geöffnet, überschrieben und zum Ziel gemacht");
  // Aufräumen darf sie als Rest dieses Prozesses entfernen – liegt sie noch da, ist sie unberührt
  if (fs.existsSync(fremd.pfad)) assert.equal(fs.readFileSync(fremd.pfad, "utf8"), "fremde Datei unter dem Temp-Namen");
});

// ── Reihenfolge und Fehler an jeder Stelle ───────────────────────────────────────────────────────────────────────
await test("Reihenfolge: schreiben → fsync → schließen → umbenennen → Ordner öffnen → Ordner-fsync", async () => {
  const o = neuerOrdner();
  const a = attrappe();
  await a.atomarSchreiben(path.join(o, "teil.3mf"), "inhalt");
  const erwartet = ["anlegen", "schreiben", "fsync", "schliessen", "umbenennen"];
  // Unter Windows lässt sich ein Ordner nicht öffnen – dort endet es beim Umbenennen
  if (process.platform !== "win32") erwartet.push("ordnerOeffnen", "ordnerFsync", "ordnerZu");
  assert.deepEqual(a.schritte, erwartet);
  if (process.platform !== "win32") assert.deepEqual(a.ordner, [o], "durchgeschrieben wird der Ordner des Ziels");
  assert.equal(fs.readFileSync(path.join(o, "teil.3mf"), "utf8"), "inhalt");
});

await test("ordnerAnlegen: jede fehlende Ebene einzeln, danach ihr Elternordner durchgeschrieben – und bei jedem Aufruf der Elternordner der letzten Ebene, auch wenn es sie schon gibt (so wird ein früher unbestätigter Ordner nachträglich bestätigt); echte Fehler (EIO, ENOSPC) kommen an, Angelegtes bleibt stehen (kein rmdir, das einen Ordner träfe, den inzwischen ein anderer benutzt); „geht hier nicht“ (EINVAL) ist keiner", async () => {
  if (process.platform === "win32") return;
  const o = neuerOrdner();
  const neu = attrappe();
  await neu.ordnerAnlegen(path.join(o, "sitzung", "tief"));
  assert.ok(fs.statSync(path.join(o, "sitzung", "tief")).isDirectory());
  // „sitzung“ steht in o, „tief“ in o/sitzung – beide Namen müssen einen Stromausfall überstehen
  const einmal = ["mkdir", "ordnerOeffnen", "ordnerFsync", "ordnerZu"];
  assert.deepEqual([neu.ordner, neu.schritte], [[o, path.join(o, "sitzung")], [...einmal, ...einmal]]);
  // vorhanden: nichts anzulegen, aber der Elternordner der letzten Ebene wird durchgeschrieben
  const durch = ["ordnerOeffnen", "ordnerFsync", "ordnerZu"];
  const da = attrappe();
  await da.ordnerAnlegen(path.join(o, "sitzung", "tief"));
  assert.deepEqual([da.ordner, da.schritte], [[path.join(o, "sitzung")], durch]);
  // Durchschreiben scheitert: Fehler – der angelegte Ordner bleibt stehen. Der nächste Aufruf findet ihn vor und
  // bestätigt ihn nachträglich (sein Elternordner wird durchgeschrieben)
  for (const code of ["EIO", "ENOSPC"]) {
    const ziel = path.join(o, `zweiter-${code}`);
    await assert.rejects(() => attrappe("ordnerFsync", code).ordnerAnlegen(ziel), fehlerMit(code), code);
    assert.ok(fs.statSync(ziel).isDirectory(), `${code}: der angelegte Ordner bleibt`);
    const nochmal = attrappe();
    await nochmal.ordnerAnlegen(ziel);
    assert.deepEqual([nochmal.ordner, nochmal.schritte], [[o], durch], `${code}: der zweite Aufruf bestätigt ihn`);
  }
  // Ein anderer benutzt den Ordner schon (Inhalt darin), und das Durchschreiben scheitert: Fehler – Ordner und Inhalt
  // bleiben, wie sie sind
  const geteilt = path.join(o, "geteilt");
  fs.mkdirSync(geteilt);
  fs.writeFileSync(path.join(geteilt, "projekt.3mf"), "in Benutzung");
  await assert.rejects(() => attrappe("ordnerFsync", "EIO").ordnerAnlegen(geteilt), fehlerMit("EIO"));
  assert.equal(fs.readFileSync(path.join(geteilt, "projekt.3mf"), "utf8"), "in Benutzung");
  // Zwischen Nachsehen und Anlegen legt ihn ein anderer an (mkdir → EEXIST): auch dann wird sein Elternordner
  // durchgeschrieben; liegt dort stattdessen eine Datei, ist das ein Fehler
  const zugleich = path.join(o, "zugleich");
  const anderer = attrappe(null, "EIO", { vorher: (wo, [p]) => wo === "mkdir" && p === zugleich && fs.mkdirSync(p) });
  await anderer.ordnerAnlegen(zugleich);
  assert.deepEqual(anderer.ordner, [o]);
  const dateiZugleich = path.join(o, "datei-zugleich");
  await assert.rejects(() => attrappe(null, "EIO", { vorher: (wo, [p]) => wo === "mkdir" && p === dateiZugleich && fs.writeFileSync(p, "x") }).ordnerAnlegen(dateiZugleich), fehlerMit("ENOTDIR"));
  // mkdir selbst scheitert (voll): Fehler, nichts angelegt
  await assert.rejects(() => attrappe("mkdir", "ENOSPC").ordnerAnlegen(path.join(o, "voll", "tief")), fehlerMit("ENOSPC"));
  assert.equal(fs.existsSync(path.join(o, "voll")), false);
  // Dateisysteme, auf denen sich ein Ordner nicht durchschreiben lässt: kein Fehler
  await attrappe("ordnerFsync", "EINVAL").ordnerAnlegen(path.join(o, "dritter"));
  assert.ok(fs.statSync(path.join(o, "dritter")).isDirectory());
  // eine Datei, wo ein Ordner sein soll, ist ein Fehler
  fs.writeFileSync(path.join(o, "datei"), "x");
  await assert.rejects(() => atomar.ordnerAnlegen(path.join(o, "datei", "unter")), (e) => ["ENOTDIR", "EEXIST"].includes(e?.code));
});

await test("ordnerAnlegen zweistufig: scheitert beim Anlegen von /basis/a das Durchschreiben von /basis, bleibt /basis vorgemerkt – der nächste Aufruf findet a vor, legt nur b an und holt /basis nach, bevor er Erfolg meldet; danach ist nichts mehr vorgemerkt. Scheitert das Nachholen, scheitert der Aufruf", async () => {
  if (process.platform === "win32") return;
  const basis = fs.realpathSync(neuerOrdner()); // vorgemerkt wird der Ordner, wie er wirklich heißt
  const a = path.join(basis, "a");
  const ziel = path.join(a, "b");
  // Das Durchschreiben von /basis scheitert (einmal bzw. immer), alles andere geht
  const basisScheitert = (wieOft) => {
    let rest = wieOft;
    return attrappe(null, "EIO", {
      vorher: (wo, [p]) => {
        if (wo === "ordnerFsync" && p === basis && rest-- > 0) throw fsFehler("EIO");
      },
    });
  };
  await assert.rejects(() => basisScheitert(1).ordnerAnlegen(ziel), fehlerMit("EIO"));
  assert.deepEqual([fs.statSync(a).isDirectory(), fs.existsSync(ziel)], [true, false], "a ist angelegt und bleibt, b noch nicht");
  // Der nächste Aufruf: b in a (a durchgeschrieben), dann das Vorgemerkte – /basis
  const nochmal = attrappe();
  await nochmal.ordnerAnlegen(ziel);
  assert.ok(fs.statSync(ziel).isDirectory());
  assert.deepEqual(nochmal.ordner, [a, basis], "/basis nachgeholt, bevor der Aufruf Erfolg meldet");
  const danach = attrappe();
  await danach.ordnerAnlegen(ziel);
  assert.deepEqual(danach.ordner, [a], "nach dem Nachholen ist nichts mehr vorgemerkt");
  // /basis wieder unbestätigt (beim Anlegen von c), und der Datenträger bestätigt es weiter nicht: wer unter /basis
  // anlegt, scheitert – auch wenn er nichts Neues anlegt
  await assert.rejects(() => basisScheitert(1).ordnerAnlegen(path.join(basis, "c")), fehlerMit("EIO"));
  await assert.rejects(() => basisScheitert(Infinity).ordnerAnlegen(ziel), fehlerMit("EIO"), "unter /basis");
  // geht es wieder, holt der nächste Aufruf darunter es nach – danach ist nichts mehr vorgemerkt
  const wieder = attrappe();
  await wieder.ordnerAnlegen(ziel);
  assert.deepEqual(wieder.ordner, [a, basis]);
  const zuletzt = attrappe();
  await zuletzt.ordnerAnlegen(ziel);
  assert.deepEqual(zuletzt.ordner, [a]);
});

// Ein Ordner, an dem Öffnen oder Durchschreiben hängt wie ein Netzlaufwerk ohne Verbindung (stelle: ordnerOeffnen bzw.
// ordnerFsync) – kommt erst nach loslassen() zurück; angefasst: wie oft es dort hing
function haengtAn(ordner, stelle) {
  let loslassen;
  const warten = new Promise((ok) => (loslassen = ok));
  const angefasst = [];
  const haengen = async () => {
    angefasst.push(stelle);
    await warten;
  };
  async function open(p, flags, ...rest) {
    const dort = p === ordner && (flags & K.O_DIRECTORY) !== 0;
    if (dort && stelle === "ordnerOeffnen") await haengen();
    const h = await fsp.open(p, flags, ...rest);
    return dort && stelle === "ordnerFsync" ? { sync: async () => (await haengen(), h.sync()), close: () => h.close() } : h;
  }
  return { ...atomar.mitFs({ ...fsp, open }), angefasst, loslassen: () => loslassen() };
}
// p binnen ms – sonst scheitert der Test, statt mitzuhängen
function binnen(ms, p, was) {
  let uhr;
  const frist = new Promise((_, nein) => (uhr = setTimeout(() => nein(new assert.AssertionError({ message: `${was}: nach ${ms} ms nicht zurück` })), ms)));
  return Promise.race([p, frist]).finally(() => clearTimeout(uhr));
}

await test("ordnerAnlegen wartet nur auf Vorgemerktes über dem Ziel, und das steht vor jedem Warten fest: ein vorgemerkter Ordner anderswo, an dem Öffnen oder Durchschreiben hängt (ein Netzlaufwerk ohne Verbindung), hält ein ordnerAnlegen hier nicht auf und wird nicht angefasst; ein Aufruf darunter wartet, bis er zurückkommt, und bestätigt ihn", async () => {
  if (process.platform === "win32") return;
  const netz = fs.realpathSync(neuerOrdner());
  for (const stelle of ["ordnerOeffnen", "ordnerFsync"]) {
    // vorgemerkt: beim Anlegen von netz/<stelle> scheiterte das Durchschreiben von netz
    const darunter = path.join(netz, stelle, "b");
    const netzScheitert = attrappe(null, "EIO", {
      vorher: (wo, [p]) => {
        if (wo === "ordnerFsync" && p === netz) throw fsFehler("EIO");
      },
    });
    await assert.rejects(() => netzScheitert.ordnerAnlegen(darunter), fehlerMit("EIO"));
    const h = haengtAn(netz, stelle);
    const hier = path.join(neuerOrdner(), "sitzung");
    await binnen(2000, h.ordnerAnlegen(hier), `${stelle}: ordnerAnlegen hier`);
    assert.deepEqual([fs.statSync(hier).isDirectory(), h.angefasst], [true, []], `${stelle}: hier angelegt, netz nicht angefasst`);
    // darunter: wartet, bis netz zurückkommt, und bestätigt es dann
    let zurueck = false;
    const wartet = h.ordnerAnlegen(darunter).then(() => (zurueck = true));
    await new Promise((ok) => setTimeout(ok, 50));
    assert.deepEqual([zurueck, h.angefasst], [false, [stelle]], `${stelle}: unter netz wird abgewartet`);
    h.loslassen();
    await wartet;
    const danach = attrappe();
    await danach.ordnerAnlegen(darunter);
    assert.deepEqual(danach.ordner, [path.dirname(darunter)], `${stelle}: netz bestätigt, nichts mehr vorgemerkt`);
  }
});

await test("ordnerAnlegen über einen Verweis (/alias → /basis): Vormerkung und Abstammung gelten für den Ordner, wie er wirklich heißt – gleich, über welchen Weg /basis vorgemerkt wurde und über welchen darunter angelegt wird: solange der Datenträger /basis nicht bestätigt, scheitert der Aufruf; danach holt der nächste es nach", async () => {
  if (process.platform === "win32") return;
  const basis = fs.realpathSync(neuerOrdner());
  const alias = path.join(neuerOrdner(), "alias");
  fs.symlinkSync(basis, alias);
  // Das Durchschreiben von /basis scheitert, über welchen Weg auch immer (einmal bzw. immer)
  const basisScheitert = (wieOft) => {
    let rest = wieOft;
    return attrappe(null, "EIO", {
      vorher: (wo, [p]) => {
        if (wo === "ordnerFsync" && fs.realpathSync(p) === basis && rest-- > 0) throw fsFehler("EIO");
      },
    });
  };
  for (const [vorgemerkt, angelegt, a] of [[basis, alias, "a"], [alias, basis, "v"]]) {
    const wege = `vorgemerkt über ${vorgemerkt === basis ? "/basis" : "/alias"}, angelegt über ${angelegt === basis ? "/basis" : "/alias"}`;
    await assert.rejects(() => basisScheitert(1).ordnerAnlegen(path.join(vorgemerkt, a, "b")), fehlerMit("EIO"), wege);
    // über den anderen Weg: a steht, angelegt wird nur b – /basis bestätigt der Datenträger weiter nicht
    await assert.rejects(() => basisScheitert(Infinity).ordnerAnlegen(path.join(angelegt, a, "b")), fehlerMit("EIO"), `${wege}: /basis unbestätigt`);
    // geht es wieder, holt der nächste Aufruf darunter es nach – danach ist nichts mehr vorgemerkt
    const wieder = attrappe();
    await wieder.ordnerAnlegen(path.join(angelegt, a, "b"));
    assert.deepEqual(wieder.ordner, [path.join(angelegt, a), basis], `${wege}: nachgeholt`);
    const danach = attrappe();
    await danach.ordnerAnlegen(path.join(angelegt, a, "b"));
    assert.deepEqual(danach.ordner, [path.join(angelegt, a)], `${wege}: nichts mehr vorgemerkt`);
  }
});

await test("Fehler vor dem Einsetzen (anlegen, schreiben, fsync, schließen, umbenennen × ENOSPC/EIO/EACCES): Ziel unverändert – Inhalt, Rechte, Inode –, keine Temp-Datei", async () => {
  for (const stelle of ["anlegen", "schreiben", "fsync", "schliessen", "umbenennen"]) {
    for (const code of ["ENOSPC", "EIO", "EACCES"]) {
      const o = neuerOrdner();
      const ziel = path.join(o, "teil.3mf");
      const alt = Buffer.alloc(4000, 0x61);
      fs.writeFileSync(ziel, alt);
      fs.chmodSync(ziel, 0o640);
      const vorher = fs.statSync(ziel);
      const wo = `${stelle}/${code}`;
      const a = attrappe(stelle, code);
      const f = await a.atomarSchreiben(ziel, Buffer.alloc(9000, 0x62)).then(() => null, (e) => e);
      assert.equal(f?.code, code, wo);
      assert.equal(f.atomar.ersetzt, false, `${wo}: der Fehler sagt „Ziel unverändert“`);
      assert.ok(fs.readFileSync(ziel).equals(alt), `${wo}: Inhalt`);
      const nachher = fs.statSync(ziel);
      assert.deepEqual([nachher.ino, nachher.mode, nachher.size], [vorher.ino, vorher.mode, vorher.size], wo);
      assert.deepEqual(fs.readdirSync(o), ["teil.3mf"], `${wo}: keine Temp-Datei`);
      // ohne vorhandenes Ziel entsteht auch keins
      const frisch = path.join(o, "frisch.3mf");
      await assert.rejects(() => attrappe(stelle, code).atomarSchreiben(frisch, "x"), fehlerMit(code), wo);
      assert.deepEqual(fs.readdirSync(o), ["teil.3mf"], `${wo}: kein halbes neues Ziel`);
    }
  }
});

await test("Fehler beim Ordner-fsync (EIO, ENOSPC): das Ziel trägt schon den neuen, vollständigen Inhalt – der Fehler sagt das; keine Temp-Datei", async () => {
  if (process.platform === "win32") return;
  for (const [stelle, code] of [["ordnerFsync", "EIO"], ["ordnerFsync", "ENOSPC"], ["ordnerOeffnen", "EIO"]]) {
    const o = neuerOrdner();
    const ziel = path.join(o, "teil.3mf");
    fs.writeFileSync(ziel, "alt");
    const neu = Buffer.alloc(9000, 0x62);
    const f = await attrappe(stelle, code).atomarSchreiben(ziel, neu).then(() => null, (e) => e);
    assert.equal(f?.code, code, stelle);
    assert.deepEqual(f.atomar, { stufe: "ordner", ersetzt: true });
    assert.ok(fs.readFileSync(ziel).equals(neu), "vollständig neu, nie gemischt");
    assert.deepEqual(fs.readdirSync(o), ["teil.3mf"]);
  }
});

await test("Ordner-fsync nicht möglich (EINVAL, ENOTSUP, EACCES beim Öffnen): kein Fehler – das Umbenennen gilt", async () => {
  if (process.platform === "win32") return;
  for (const [stelle, code] of [["ordnerFsync", "EINVAL"], ["ordnerFsync", "ENOTSUP"], ["ordnerOeffnen", "EACCES"], ["ordnerOeffnen", "EISDIR"]]) {
    const o = neuerOrdner();
    const ziel = path.join(o, "teil.3mf");
    await attrappe(stelle, code).atomarSchreiben(ziel, "neu");
    assert.equal(fs.readFileSync(ziel, "utf8"), "neu", `${stelle}/${code}`);
    assert.deepEqual(fs.readdirSync(o), ["teil.3mf"]);
  }
});

await test("vorEinsetzen läuft, wenn die neue Datei vollständig bereitliegt (Ziel noch alt); wirft es, bleibt das Ziel und nichts liegt herum", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "teil.3mf");
  fs.writeFileSync(ziel, "alt");
  let gesehen = null;
  await atomar.atomarSchreiben(ziel, "neu", {
    vorEinsetzen: async () => {
      const t = temps(o);
      gesehen = { ziel: fs.readFileSync(ziel, "utf8"), temp: t.length === 1 ? fs.readFileSync(path.join(o, t[0]), "utf8") : null };
    },
  });
  assert.deepEqual(gesehen, { ziel: "alt", temp: "neu" });
  assert.equal(fs.readFileSync(ziel, "utf8"), "neu");
  const f = await atomar.atomarSchreiben(ziel, "drittes", { vorEinsetzen: async () => { throw new Error("nein"); } }).then(() => null, (e) => e);
  assert.equal(f?.message, "nein");
  assert.deepEqual(f.atomar, { stufe: "vorher", ersetzt: false });
  assert.equal(fs.readFileSync(ziel, "utf8"), "neu");
  assert.deepEqual(fs.readdirSync(o), ["teil.3mf"]);
});

await test("exklusiv ohne harte Links: unter dem Zielnamen liegt bis zum Einsetzen nichts (keine leere Reservierung, die ein kill -9 stehen ließe); scheitert das Einsetzen, bleibt der Name frei und ersetzt ist false", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "export.stl");
  const belegt = [];
  // vor dem Umbenennen nachsehen: früher lag hier schon eine leere Datei – nach einem Absturz genau in diesem Augenblick
  // bliebe sie stehen und sähe aus wie ein fertiger Export
  const beobachtet = attrappe("link", "EPERM", { vorher: (wo, [, b]) => wo === "umbenennen" && b === ziel && belegt.push(fs.existsSync(ziel)) });
  await beobachtet.atomarSchreiben(ziel, "neu", { exklusiv: true });
  assert.deepEqual(belegt, [false], "der Zielname war bis zum Einsetzen frei");
  assert.equal(fs.readFileSync(ziel, "utf8"), "neu");
  assert.equal(rechte(ziel), 0o666 & ~UMASK);
  // Einsetzen scheitert (Schreibfehler beim Umbenennen): nichts unter dem Namen, keine Temp-Datei
  const zwei = path.join(o, "zwei.stl");
  const f = await attrappe({ link: "EPERM", umbenennen: "EIO" }).atomarSchreiben(zwei, "x", { exklusiv: true }).then(() => null, (e) => e);
  assert.deepEqual([f?.code, f?.atomar], ["EIO", { stufe: "einsetzen", ersetzt: false }]);
  assert.deepEqual(fs.readdirSync(o), ["export.stl"]);
  // Fehler beim Nachsehen (nicht „gibt es nicht“): kein Einsetzen
  const drei = path.join(o, "drei.stl");
  const unklar = attrappe("link", "EPERM", { lstat: async (p, echt) => (p === drei ? Promise.reject(fsFehler("EIO")) : echt(p)) });
  await assert.rejects(() => unklar.atomarSchreiben(drei, "x", { exklusiv: true }), fehlerMit("EIO"));
  assert.deepEqual(fs.readdirSync(o), ["export.stl"]);
});

await test("exklusiv: nie ersetzen – vorhandenes Ziel (auch ein Verweis) → EEXIST und unverändert; ohne harte Links: erst nachsehen, dann umbenennen", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "export.stl");
  await atomar.atomarSchreiben(ziel, "eins", { exklusiv: true });
  assert.equal(fs.readFileSync(ziel, "utf8"), "eins");
  assert.equal(fs.statSync(ziel).nlink, 1, "der Temp-Name ist wieder weg");
  assert.equal(rechte(ziel), 0o666 & ~UMASK);
  await assert.rejects(() => atomar.atomarSchreiben(ziel, "zwei", { exklusiv: true }), fehlerMit("EEXIST"));
  assert.equal(fs.readFileSync(ziel, "utf8"), "eins");
  fs.writeFileSync(path.join(o, "opfer"), "unberührt");
  fs.symlinkSync(path.join(o, "opfer"), path.join(o, "verweis.stl"));
  await assert.rejects(() => atomar.atomarSchreiben(path.join(o, "verweis.stl"), "x", { exklusiv: true }), fehlerMit("EEXIST"));
  assert.equal(fs.readFileSync(path.join(o, "opfer"), "utf8"), "unberührt");
  // Dateisystem ohne harte Links (FAT, exFAT): link scheitert mit EPERM
  const ohne = attrappe("link", "EPERM");
  const zwei = path.join(o, "zwei.stl");
  await ohne.atomarSchreiben(zwei, "ohne Link", { exklusiv: true });
  assert.equal(fs.readFileSync(zwei, "utf8"), "ohne Link");
  await assert.rejects(() => attrappe("link", "EPERM").atomarSchreiben(zwei, "nochmal", { exklusiv: true }), fehlerMit("EEXIST"));
  assert.equal(fs.readFileSync(zwei, "utf8"), "ohne Link");
  await assert.rejects(() => attrappe("link", "EPERM").atomarSchreiben(path.join(o, "verweis.stl"), "x", { exklusiv: true }), fehlerMit("EEXIST"), "auch ein Verweis belegt den Namen");
  assert.equal(fs.readFileSync(path.join(o, "opfer"), "utf8"), "unberührt");
  // ein anderer Link-Fehler (voller Datenträger) ist ein Fehler, kein Anlass für die Reservierung
  await assert.rejects(() => attrappe("link", "ENOSPC").atomarSchreiben(path.join(o, "drei.stl"), "x", { exklusiv: true }), fehlerMit("ENOSPC"));
  assert.deepEqual(fs.readdirSync(o).sort(), ["export.stl", "opfer", "verweis.stl", "zwei.stl"]);
});

await test("exklusiv ohne harte Links, mehrere gleichzeitige Schreibvorgänge auf denselben Namen im selben Prozess: Nachsehen und Umbenennen laufen nacheinander – genau einer gelingt, die anderen scheitern mit EEXIST, nichts ist überschrieben", async () => {
  const o = neuerOrdner();
  // Dateisystem ohne harte Links, und das Umbenennen braucht seine Zeit: ohne Sperre sähen alle den Namen frei, und
  // jedes Umbenennen ersetzte das vorige
  const ohneLinks = () => atomar.mitFs({ ...fsp, link: async () => Promise.reject(fsFehler("EPERM")), rename: async (a, b) => (await new Promise((ok) => setTimeout(ok, 30)), fsp.rename(a, b)) });
  for (const anzahl of [2, 4]) {
    const ziel = path.join(o, `export-${anzahl}.stl`);
    // je Schreiber eine eigene Modul-Instanz: die Sperre gilt im ganzen Prozess
    const inhalte = Array.from({ length: anzahl }, (_, i) => `Schreiber ${i}`);
    const r = await Promise.allSettled(inhalte.map((d) => ohneLinks().atomarSchreiben(ziel, d, { exklusiv: true })));
    const gelungen = inhalte.filter((_, i) => r[i].status === "fulfilled");
    const gescheitert = r.filter((x) => x.status === "rejected").map((x) => x.reason?.code);
    assert.deepEqual([gelungen.length, gescheitert], [1, Array(anzahl - 1).fill("EEXIST")], `${anzahl}: ${r.map((x) => x.status).join(", ")}`);
    assert.equal(fs.readFileSync(ziel, "utf8"), gelungen[0], `${anzahl}: der eine, der gelang, steht da – nicht überschrieben`);
  }
  assert.deepEqual(fs.readdirSync(o).sort(), ["export-2.stl", "export-4.stl"], "keine Temp-Reste");
});

await test("exklusiv ohne harte Links über verschiedene Wege zum selben Ordner (ein Verweis auf ihn, einer auf den Ordner darüber, „..“ hinter einem Verweis): dieselbe Sperre – genau einer gelingt, die anderen scheitern mit EEXIST, nichts ist überschrieben", async () => {
  const o = neuerOrdner();
  const echt = path.join(o, "echt");
  fs.mkdirSync(echt);
  fs.symlinkSync(echt, path.join(o, "verweis"));
  fs.symlinkSync(o, path.join(o, "oben"));
  // wie oben: keine harten Links, das Umbenennen braucht seine Zeit – ohne gemeinsame Sperre sähen alle den Namen frei
  const ohneLinks = () => atomar.mitFs({ ...fsp, link: async () => Promise.reject(fsFehler("EPERM")), rename: async (a, b) => (await new Promise((ok) => setTimeout(ok, 30)), fsp.rename(a, b)) });
  const wege = [path.join(echt, "teil.stl"), path.join(o, "verweis", "teil.stl"), path.join(o, "oben", "echt", "teil.stl")];
  const r = await Promise.allSettled(wege.map((z, i) => ohneLinks().atomarSchreiben(z, `über Weg ${i}`, { exklusiv: true })));
  const gelungen = wege.flatMap((_, i) => (r[i].status === "fulfilled" ? [i] : []));
  const gescheitert = r.filter((x) => x.status === "rejected").map((x) => x.reason?.code);
  assert.deepEqual([gelungen.length, gescheitert], [1, ["EEXIST", "EEXIST"]], r.map((x) => x.status).join(", "));
  assert.equal(fs.readFileSync(path.join(echt, "teil.stl"), "utf8"), `über Weg ${gelungen[0]}`, "der eine, der gelang, steht da – nicht überschrieben");
  assert.deepEqual(fs.readdirSync(echt), ["teil.stl"], "keine Temp-Reste");
  // „..“ hinter einem Verweis löst das Betriebssystem erst nach dem Verweis auf: mit /basis/link → /usb/sub ist
  // /basis/link/../teil.stl /usb/teil.stl, nicht /basis/teil.stl (was ein Kürzen vor dem Auflösen ergäbe)
  const usb = path.join(o, "usb");
  const basis = path.join(o, "basis");
  fs.mkdirSync(path.join(usb, "sub"), { recursive: true });
  fs.mkdirSync(basis);
  fs.symlinkSync(path.join(usb, "sub"), path.join(basis, "link"));
  const zurueck = [path.join(usb, "teil.stl"), [basis, "link", "..", "teil.stl"].join(path.sep)];
  const r2 = await Promise.allSettled(zurueck.map((z, i) => ohneLinks().atomarSchreiben(z, `mit „..“ ${i}`, { exklusiv: true })));
  const gelungen2 = zurueck.flatMap((_, i) => (r2[i].status === "fulfilled" ? [i] : []));
  const gescheitert2 = r2.filter((x) => x.status === "rejected").map((x) => x.reason?.code);
  assert.deepEqual([gelungen2.length, gescheitert2], [1, ["EEXIST"]], `„..“: ${r2.map((x) => x.status).join(", ")}`);
  assert.equal(fs.readFileSync(path.join(usb, "teil.stl"), "utf8"), `mit „..“ ${gelungen2[0]}`, "„..“: der eine, der gelang, steht da");
  assert.deepEqual([fs.readdirSync(usb).sort(), fs.readdirSync(basis)], [["sub", "teil.stl"], ["link"]], "„..“: nichts unter /basis/teil.stl, keine Temp-Reste");
});

// ── Aufräumen ────────────────────────────────────────────────────────────────────────────────────────────────────
await test("Reste: Temp-Dateien toter Prozesse, früherer Systemstarts und eigene, an denen niemand schreibt, verschwinden beim nächsten Schreiben – fremde Dateien und lebende Schreiber nie, auch nicht nach Tagen", async () => {
  if (!LINUX || !HERKUNFT) return;
  const o = neuerOrdner();
  const fremd = await fremdStarten();
  try {
    const anlegen = (name, inhalt = "rest") => fs.writeFileSync(path.join(o, name), inhalt);
    // Reste: toter Prozess (beide Muster), eigene Nummer ohne laufendes Schreiben, ein früherer Systemstart (auch wenn
    // unter der Nummer jetzt ein Prozess mit genau diesen Start-Takten läuft)
    const reste = [restName(TOT), restName(TOT, "ffffffffffff"), altName(TOT), restName(process.pid, "aaaaaaaaaaaa"), restName(fremd.pid, "abababababab", { boot: ANDERER_BOOT, takte: fremd.takte })];
    for (const r of reste) anlegen(r);
    // Ein lebender fremder Prozess, dessen Temp-Datei seit zwei Tagen unverändert ist: so sieht der harte Link aus, den
    // eine Sicherungskopie gerade anlegt (sicherungen.cjs) – er erbt die mtime des Projekts. Ein Alter macht ihn nicht
    // zum Rest.
    const alterLink = restName(fremd.pid, "bbbbbbbbbbbb", { takte: fremd.takte });
    const vorgestern = new Date(Date.now() - 2 * 24 * 3600 * 1000);
    // bleiben: lebende fremde Schreiber (frisch und alt, auch im älteren Muster); alles, was nicht genau ein Muster ist
    const bleiben = [
      alterLink,
      restName(fremd.pid, "cccccccccccc", { takte: fremd.takte }),
      altName(fremd.pid, "cdcdcdcdcdcd"),
      "notizen.txt",
      "teil.3mf.formwerk-tmp",
      ".formwerk-abc-0123456789ab.tmp", // keine Prozessnummer
      ".formwerk-0-0123456789ab.tmp", // 0 ist keine Prozessnummer
      `.formwerk-${TOT}-ABCDEF012345.tmp`, // Großbuchstaben
      `.formwerk-${TOT}-0123456789a.tmp`, // 11 statt 12 Zeichen
      `.formwerk-${TOT}-0123456789ab.tmp.bak`,
      `x.formwerk-${TOT}-0123456789ab.tmp`,
      `.formwerk-${TOT}-999999999999.TMP`,
      `.formwerk-${TOT}-${HERKUNFT}-${BOOT.slice(1)}-1-0123456789ab.tmp`, // Systemstart 7 statt 8 Zeichen
      `.formwerk-${TOT}-${HERKUNFT}-${BOOT.toUpperCase().replace(/^[0-9]/, "A")}-1-0123456789ab.tmp`, // Großbuchstaben
      `.formwerk-${TOT}-${HERKUNFT}-${BOOT}-01-0123456789ab.tmp`, // Takte mit führender Null
      `.formwerk-${TOT}-${HERKUNFT}-${BOOT}-x1-0123456789ab.tmp`,
      `.formwerk-${TOT}-${HERKUNFT}-${BOOT}--0123456789ab.tmp`,
      `.formwerk-${TOT}-${HERKUNFT.slice(1)}-${BOOT}-1-0123456789ab.tmp`, // Herkunft 7 statt 8 Zeichen
      `.formwerk-${TOT}-${BOOT}-1-0123456789ab.tmp`, // Muster einer Vorabversion (ohne Herkunft) – nie in einem Release
    ];
    for (const b of bleiben) anlegen(b, "bleibt");
    fs.utimesSync(path.join(o, alterLink), vorgestern, vorgestern);
    fs.mkdirSync(path.join(o, restName(TOT, "dddddddddddd"))); // Ordner mit passendem Namen
    fs.writeFileSync(path.join(o, restName(TOT, "dddddddddddd"), "inhalt"), "bleibt");
    anlegen("opfer.txt", "unberührt");
    fs.symlinkSync(path.join(o, "opfer.txt"), path.join(o, restName(TOT, "eeeeeeeeeeee"))); // Verweis mit passendem Namen
    const soll = [...bleiben, restName(TOT, "dddddddddddd"), restName(TOT, "eeeeeeeeeeee"), "opfer.txt", "teil.3mf"].sort();

    await atomar.atomarSchreiben(path.join(o, "teil.3mf"), "neu");
    assert.deepEqual(fs.readdirSync(o).sort(), soll);
    for (const b of bleiben) assert.equal(fs.readFileSync(path.join(o, b), "utf8"), "bleibt", b);
    assert.equal(fs.readFileSync(path.join(o, "opfer.txt"), "utf8"), "unberührt");
    assert.equal(fs.readFileSync(path.join(o, restName(TOT, "dddddddddddd"), "inhalt"), "utf8"), "bleibt");
    // beim Start: resteAufraeumen nennt, was es gelöscht hat – ein zweiter Lauf findet nichts mehr
    for (const r of reste) anlegen(r);
    assert.deepEqual((await atomar.resteAufraeumen(o)).sort(), [...reste].sort());
    assert.deepEqual(await atomar.resteAufraeumen(o), []);
    assert.deepEqual(fs.readdirSync(o).sort(), soll);
    assert.deepEqual(await atomar.resteAufraeumen(path.join(o, "gibt-es-nicht")), [], "fehlender Ordner ist kein Fehler");
  } finally {
    fremd.kind.kill("SIGKILL");
  }
});

await test("Reste: an einer Datei, die gerade geschrieben wird, vergreift sich das Aufräumen nicht – auch nicht bei acht gleichzeitigen Schreibern im selben Ordner", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "teil.3mf");
  let geloescht = null;
  await atomar.atomarSchreiben(ziel, "neu", { vorEinsetzen: async () => void (geloescht = await atomar.resteAufraeumen(o)) });
  assert.deepEqual(geloescht, [], "die eigene Temp-Datei in Arbeit bleibt stehen");
  assert.equal(fs.readFileSync(ziel, "utf8"), "neu");
  const inhalte = Array.from({ length: 8 }, (_, i) => Buffer.alloc(200_000 + i, 0x30 + i));
  await Promise.all(inhalte.map((d, i) => atomar.atomarSchreiben(path.join(o, `gleichzeitig-${i}.bin`), d)));
  for (const [i, d] of inhalte.entries()) assert.ok(fs.readFileSync(path.join(o, `gleichzeitig-${i}.bin`)).equals(d), `Schreiber ${i}`);
  assert.deepEqual(temps(o), []);
  // mitTemp: Arbeitsname nach demselben Muster, während der Arbeit geschützt, danach weg
  let name = null;
  await atomar.mitTemp(o, async (p) => {
    name = path.basename(p);
    fs.writeFileSync(p, "in Arbeit");
    assert.deepEqual(await atomar.resteAufraeumen(o), []);
    assert.ok(fs.existsSync(p));
  });
  assert.match(name, HERKUNFT ? atomar.TEMP_MUSTER : atomar.TEMP_MUSTER_ALT);
  assert.deepEqual(temps(o), []);
});

await test("Reste: wer die Temp-Datei angelegt hat, steht in ihrem Namen (Prozessnummer, Herkunft, Systemstart, Start-Takte) – lebt unter der Nummer inzwischen ein anderer Prozess (andere Start-Takte), ist sie ein Rest; Uhrzeit, ctime und mtime zählen nicht (die Uhr darf springen); ist /proc nicht lesbar, bleibt sie", async () => {
  if (!LINUX || !HERKUNFT) return;
  const o = neuerOrdner();
  // Der eigene Name trägt Nummer, Herkunft, Systemstart und Start-Takte dieses Prozesses
  let inArbeit = null;
  await atomar.atomarSchreiben(path.join(o, "teil.3mf"), "neu", { vorEinsetzen: async () => void (inArbeit = temps(o)) });
  assert.equal(inArbeit.length, 1);
  assert.match(inArbeit[0], new RegExp(`^\\.formwerk-${process.pid}-${HERKUNFT}-${BOOT}-${EIGENE_TAKTE}-[0-9a-f]{12}\\.tmp$`));
  const fremd = await fremdStarten();
  try {
    const seiner = restName(fremd.pid, "aaaaaaaaaaaa", { takte: fremd.takte }); // lebt, gleiche Start-Takte: in Arbeit
    const neuVergeben = restName(fremd.pid, "bbbbbbbbbbbb", { takte: plusEins(fremd.takte) }); // die Nummer gehört jetzt einem anderen
    const eigeneFrueher = restName(process.pid, "cccccccccccc", { takte: plusEins(EIGENE_TAKTE) }); // ein früherer Prozess mit unserer Nummer
    const seinerAlt = altName(fremd.pid, "acacacacacac"); // derselbe lebende Schreiber, älteres Muster
    for (const n of [seiner, neuVergeben, eigeneFrueher, seinerAlt]) fs.writeFileSync(path.join(o, n), "rest");
    // Die Uhr springt: ctime und mtime liegen zehn Jahre zurück bzw. voraus – die Einordnung bleibt dieselbe (früher
    // galt eine Datei als Rest, deren ctime vor dem Start ihres lebenden Prozesses lag)
    const zehnJahre = 10 * 365 * 24 * 3600 * 1000;
    for (const sprung of [-zehnJahre, zehnJahre]) {
      const lstat = async (p, echt) => mitZeiten(await echt(p), Date.now() + sprung);
      const weg = await attrappe(null, "EIO", { lstat }).resteAufraeumen(o);
      assert.deepEqual(weg.sort(), [eigeneFrueher, neuVergeben].sort(), `Sprung ${sprung > 0 ? "vor" : "zurück"}`);
      assert.deepEqual(fs.readdirSync(o).sort(), [seinerAlt, seiner, "teil.3mf"].sort());
      for (const n of [neuVergeben, eigeneFrueher]) fs.writeFileSync(path.join(o, n), "rest");
    }
    fs.unlinkSync(path.join(o, seinerAlt));
    // /proc nicht lesbar (hidepid): wem die Nummer jetzt gehört, ist unklar – die Datei bleibt, auch mit anderen
    // Start-Takten. Ein toter Prozess und ein früherer Systemstart sind trotzdem Reste.
    const tot = restName(TOT);
    const frueherGestartet = restName(fremd.pid, "dddddddddddd", { boot: ANDERER_BOOT, takte: fremd.takte });
    for (const n of [tot, frueherGestartet]) fs.writeFileSync(path.join(o, n), "rest");
    const ohneProc = attrappe(null, "EIO", { readFile: async (p, echt, ...rest) => (String(p).startsWith("/proc/") ? Promise.reject(fsFehler("EACCES")) : echt(p, ...rest)) });
    assert.deepEqual((await ohneProc.resteAufraeumen(o)).sort(), [frueherGestartet, tot].sort());
    assert.deepEqual(fs.readdirSync(o).sort(), [eigeneFrueher, neuVergeben, seiner, "teil.3mf"].sort());
    // Älteres Muster (nur die Nummer): ohne Start-Takte ist nur ein toter Prozess sicher weg – ein lebender bleibt,
    // auch die eigene Nummer (diese Version schreibt das Muster nicht mehr, ein anderer Formwerk-Prozess vielleicht)
    const altLebt = altName(fremd.pid, "eeeeeeeeeeee");
    const altEigen = altName(process.pid, "efefefefefef");
    const altTot = altName(TOT, "fefefefefefe");
    for (const n of [altLebt, altEigen, altTot]) fs.writeFileSync(path.join(o, n), "rest");
    assert.deepEqual((await atomar.resteAufraeumen(o)).sort(), [altTot, eigeneFrueher, neuVergeben].sort());
    assert.deepEqual(fs.readdirSync(o).sort(), [altEigen, altLebt, seiner, "teil.3mf"].sort());
    // Ist der Schreiber tot, ist auch seine Datei ein Rest
    fremd.kind.kill("SIGKILL");
    await new Promise((ok) => fremd.kind.once("exit", ok));
    await bisTot(fremd.pid);
    assert.deepEqual((await atomar.resteAufraeumen(o)).sort(), [altLebt, seiner].sort());
  } finally {
    fremd.kind.kill("SIGKILL");
  }
});

await test("Reste: eine Temp-Datei anderer Herkunft (ein zweiter Rechner am selben Netzlaufwerk, ein Container mit eigenen Prozessnummern) bleibt immer stehen – mit toter Nummer, aus einem anderen Systemstart, mit Nummer und Start-Takten dieses Prozesses, unter einer neu vergebenen Nummer; dieselben Namen mit der eigenen Herkunft sind Reste wie bisher", async () => {
  if (!LINUX || !HERKUNFT) return;
  const o = neuerOrdner();
  const fremd = await fremdStarten();
  try {
    // Hier hieße jeder dieser Namen „Rest“ – mit fremder Herkunft sagt die Nummer hier nichts (dort lebt der Schreiber
    // vielleicht und schreibt gerade)
    const varianten = (herkunft) => [
      restName(TOT, "0a0a0a0a0a0a", { herkunft }),
      restName(fremd.pid, "1a1a1a1a1a1a", { herkunft, boot: ANDERER_BOOT, takte: fremd.takte }),
      restName(process.pid, "2a2a2a2a2a2a", { herkunft }),
      restName(fremd.pid, "3a3a3a3a3a3a", { herkunft, takte: plusEins(fremd.takte) }),
    ];
    const fremde = varianten(ANDERE_HERKUNFT);
    const eigene = varianten(HERKUNFT);
    for (const n of [...fremde, ...eigene]) fs.writeFileSync(path.join(o, n), "in Arbeit?");
    await atomar.atomarSchreiben(path.join(o, "teil.3mf"), "neu");
    assert.deepEqual(fs.readdirSync(o).sort(), [...fremde, "teil.3mf"].sort(), "die eigene Herkunft ist aufgeräumt, die fremde steht");
    for (const n of fremde) assert.equal(fs.readFileSync(path.join(o, n), "utf8"), "in Arbeit?", n);
    assert.deepEqual(await atomar.resteAufraeumen(o), [], "auch beim Start bleibt sie");
    // auch ohne lesbares /proc
    const ohneProc = attrappe(null, "EIO", { readFile: async (p, echt, ...rest) => (String(p).startsWith("/proc/") ? Promise.reject(fsFehler("EACCES")) : echt(p, ...rest)) });
    assert.deepEqual(await ohneProc.resteAufraeumen(o), []);
  } finally {
    fremd.kind.kill("SIGKILL");
  }
});

await test("Herkunft nicht zu ermitteln (keine Maschinenkennung, Namensraum oder /proc nicht lesbar): Temp-Namen im älteren Muster, und aufgeräumt wird wie bisher nur dieses (toter Schreiber) – Dateien mit Herkunft bleiben, ob sie von hier sind, lässt sich nicht sagen. kennungLesen: /var/lib/dbus/machine-id, wenn /etc/machine-id fehlt oder keine Kennung ist", async () => {
  // kennungLesen mit nachgestellten Dateien: /proc/self/stat mit Klammern und Leerzeichen im Namen, Feld 22 = 987654
  const id = "0123456789abcdef0123456789abcdef";
  const id2 = "fedcba9876543210fedcba9876543210";
  const ns = "pid:[4026531836]";
  const felder = ["S", ...Array.from({ length: 18 }, (_, i) => String(i + 4)), "987654", "0", "0"];
  const basis = { "/proc/sys/kernel/random/boot_id": "0123abcd-ef01-2345-6789-abcdef012345\n", "/proc/self/stat": `4242 (form (w) erk) ${felder.join(" ")}\n` };
  const lesen = (dateien) => (p) => {
    if (Object.hasOwn(dateien, p)) return dateien[p];
    throw fsFehler("ENOENT");
  };
  const k = (dateien, namensraum = () => ns) => atomar.kennungLesen(lesen({ ...basis, ...dateien }), namensraum);
  const soll = { herkunft: herkunftVon(id, ns), boot: "0123abcd", takte: "987654" };
  assert.deepEqual(k({ "/etc/machine-id": `${id}\n` }), soll);
  assert.deepEqual(k({ "/var/lib/dbus/machine-id": `${id}\n` }), soll, "/etc/machine-id fehlt");
  assert.deepEqual(k({ "/etc/machine-id": "uninitialized\n", "/var/lib/dbus/machine-id": `${id2}\n` }), { ...soll, herkunft: herkunftVon(id2, ns) }, "keine Kennung in /etc/machine-id");
  assert.notEqual(k({ "/etc/machine-id": id }, () => "pid:[4026532999]").herkunft, soll.herkunft, "anderer PID-Namensraum, andere Herkunft");
  assert.equal(k({}), null, "keine Maschinenkennung");
  assert.equal(k({ "/etc/machine-id": "" }), null, "leere Maschinenkennung");
  const gesperrt = () => {
    throw fsFehler("EACCES");
  };
  assert.equal(k({ "/etc/machine-id": id }, gesperrt), null, "Namensraum nicht lesbar");
  assert.equal(atomar.kennungLesen(lesen({ "/etc/machine-id": id, "/proc/self/stat": basis["/proc/self/stat"] }), () => ns), null, "kein Systemstart");
  if (LINUX && HERKUNFT) assert.deepEqual(atomar.kennungLesen(), { herkunft: HERKUNFT, boot: BOOT, takte: EIGENE_TAKTE }, "dieser Prozess");

  // Ein Formwerk ohne ermittelbare Herkunft schreibt das ältere Muster und räumt nur das auf (wie bisher)
  if (!LINUX || !HERKUNFT) return;
  const o = neuerOrdner();
  const ohne = atomar.mitFs(fsp, () => null);
  let inArbeit = null;
  await ohne.atomarSchreiben(path.join(o, "teil.3mf"), "neu", { vorEinsetzen: async () => void (inArbeit = temps(o)) });
  assert.equal(inArbeit.length, 1);
  assert.match(inArbeit[0], new RegExp(`^\\.formwerk-${process.pid}-[0-9a-f]{12}\\.tmp$`));
  const mitHerkunft = [restName(TOT), restName(TOT, "1b1b1b1b1b1b", { herkunft: ANDERE_HERKUNFT }), restName(process.pid, "2b2b2b2b2b2b", { takte: plusEins(EIGENE_TAKTE) })];
  const altTot = altName(TOT, "3b3b3b3b3b3b");
  for (const n of [...mitHerkunft, altTot]) fs.writeFileSync(path.join(o, n), "x");
  assert.deepEqual(await ohne.resteAufraeumen(o), [altTot]);
  assert.deepEqual(fs.readdirSync(o).sort(), [...mitHerkunft, "teil.3mf"].sort());
});

await test("fehlerGrund: Klartext mit Code für die bekannten Schreibfehler, sonst die Nachricht", () => {
  const f = (code, message = "x") => Object.assign(new Error(message), { code });
  assert.equal(atomar.fehlerGrund(f("ENOSPC")), "kein Platz mehr auf dem Datenträger (ENOSPC)");
  assert.equal(atomar.fehlerGrund(f("EACCES")), "keine Schreibrechte für den Ordner oder die Datei (EACCES)");
  assert.equal(atomar.fehlerGrund(f("EROFS")), "der Datenträger ist schreibgeschützt (EROFS)");
  assert.equal(atomar.fehlerGrund(f("EIO")), "Schreibfehler des Datenträgers (EIO)");
  assert.equal(atomar.fehlerGrund(f("EWASNEUES", "ganz anderer Fehler")), "ganz anderer Fehler");
  assert.equal(atomar.fehlerGrund(new Error("ohne Code")), "ohne Code");
  assert.equal(atomar.fehlerGrund("nur Text"), "nur Text");
});

// ── Sitzungsablage ohne Absturz: Lesefehler, Durchschreiben der Verschiebungen, Marke ────────────────────────────────
const sitzungInfo = (name) => JSON.stringify({ name, pfad: null, zeit: "2026-11-21T10:00:00.000Z", objekte: 1 });
const unter = (nutzer, ...teile) => path.join(nutzer, ...teile);
const textVon = (datei) => fs.readFileSync(datei, "utf8");

await test("Sitzungsablage: ein Lesefehler (EIO) beim Nachsehen heißt nicht „gibt es nicht“ – beim Melden wird nichts gelöscht, Schreiben und Löschen scheitern mit dem Fehler, Wartende bleiben; geht es wieder, wird angeboten", async () => {
  const nutzer = neuerOrdner();
  const erste = sitzungsAblage({ ordner: nutzer });
  await erste.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), (await erste.lesen()).marke);
  // dazu eine wartende Wiederherstellung von früher
  fs.mkdirSync(unter(nutzer, "autosave-vorher", "1"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave-vorher", "1", "projekt.3mf"), "Stand W");
  // Absturz. Beim nächsten Melden liefert lstat für beide Projektdateien einen Lesefehler (wackliger Datenträger)
  const unklar = new Set([unter(nutzer, "autosave", "projekt.3mf"), unter(nutzer, "autosave-vorher", "1", "projekt.3mf")]);
  const zweite = sitzungsAblage({ ordner: nutzer });
  await mitFsp({ lstat: (echt) => async (p, ...r) => (unklar.has(p) ? Promise.reject(fsFehler("EIO")) : echt(p, ...r)) }, async () => {
    const r = await zweite.lesen();
    assert.equal(typeof r.marke, "number");
    await assert.rejects(() => zweite.schreiben(Buffer.from("Stand B"), sitzungInfo("B"), r.marke), fehlerMit("EIO"));
    await assert.rejects(() => zweite.loeschen(r.marke), fehlerMit("EIO"));
  });
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand A", "der liegengebliebene Autosave ist nicht gelöscht");
  assert.equal(textVon(unter(nutzer, "autosave-vorher", "1", "projekt.3mf")), "Stand W", "die wartende ist nicht als Rest aufgeräumt");
  // ohne Lesefehler: beiseitegelegt und angeboten – die jüngste zuerst, die ältere wartet
  const { angebot } = await sitzungsAblage({ ordner: nutzer }).lesen();
  assert.deepEqual([Buffer.from(angebot.daten).toString(), angebot.kennung, angebot.weitere], ["Stand A", "2", 1]);
});

await test("Sitzungsablage: info.json über der Größengrenze (64 KiB) wird nicht durchgereicht – die Sicherung wird ohne Angaben angeboten, genau an der Grenze mit ihnen", async () => {
  const nutzer = neuerOrdner();
  const wartend = (nr, info) => {
    fs.mkdirSync(unter(nutzer, "autosave-vorher", nr), { recursive: true });
    fs.writeFileSync(unter(nutzer, "autosave-vorher", nr, "projekt.3mf"), `Stand ${nr}`);
    fs.writeFileSync(unter(nutzer, "autosave-vorher", nr, "info.json"), info);
  };
  const GRENZE = 64 * 1024;
  wartend("1", "x".repeat(GRENZE));
  wartend("2", "y".repeat(GRENZE + 1));
  const ablage = sitzungsAblage({ ordner: nutzer });
  const zwei = (await ablage.lesen()).angebot;
  assert.deepEqual([zwei.kennung, Buffer.from(zwei.daten).toString(), zwei.info], ["2", "Stand 2", null], "zu groß: ohne Angaben");
  const eins = (await ablage.entscheiden("2", "verwerfen")).angebot;
  assert.deepEqual([eins.kennung, eins.info?.length], ["1", GRENZE], "genau an der Grenze: mit Angaben");
});

await test("Sitzungsablage: Verwerfen bricht mitten im Löschen ab – die Projektdatei ist als Erstes weg, der Rest wird nicht wieder als Sicherung angeboten und beim Melden aufgeräumt", async () => {
  const nutzer = neuerOrdner();
  fs.mkdirSync(unter(nutzer, "autosave-vorher", "1"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave-vorher", "1", "projekt.3mf"), "Stand A");
  fs.writeFileSync(unter(nutzer, "autosave-vorher", "1", "info.json"), sitzungInfo("A"));
  const ablage = sitzungsAblage({ ordner: nutzer });
  const { angebot } = await ablage.lesen();
  assert.equal(angebot.kennung, "1");
  // Das rekursive Löschen des Ordners stirbt, nachdem es nur die Angaben entfernt hat (kill -9, Datenträgerfehler)
  await mitFsp({ rm: (echt) => async (p, o) => (o?.recursive ? (await echt(unter(p, "info.json"), { force: true }), Promise.reject(fsFehler("EIO"))) : echt(p, o)) }, async () => {
    await assert.rejects(() => ablage.entscheiden("1", "verwerfen"), fehlerMit("EIO"));
  });
  assert.equal(fs.existsSync(unter(nutzer, "autosave-vorher", "1", "projekt.3mf")), false, "die Projektdatei wird vor allem anderen gelöscht");
  // Nach dem Neustart: nichts wird angeboten, der Rest ohne Projektdatei ist aufgeräumt
  const danach = await sitzungsAblage({ ordner: nutzer }).lesen();
  assert.equal(danach.angebot, null, "die verworfene Sicherung wird wieder angeboten");
  assert.equal(fs.existsSync(unter(nutzer, "autosave-vorher")), false);
});

await test("Sitzungsablage: jedes Verschieben eines Ordners (Beiseitelegen, Wiederherstellen) schreibt danach beide Elternordner durch, bevor es weitergeht; bestätigt der Datenträger das nicht, sagt die Antwort es", async () => {
  if (process.platform === "win32") return;
  const nutzer = neuerOrdner();
  const rel = (p) => path.relative(nutzer, p) || ".";
  const log = [];
  const beobachten = (fsyncFehler = null) => ({
    rename: (echt) => async (a, b) => {
      await echt(a, b);
      log.push(`umbenannt ${rel(a)} → ${rel(b)}`);
    },
    open: (echt) => async (p, flags, ...r) => {
      const h = await echt(p, flags, ...r);
      if (typeof flags !== "number" || !(flags & K.O_DIRECTORY)) return h;
      return {
        sync: async () => {
          if (fsyncFehler) throw fsFehler(fsyncFehler);
          await h.sync();
          log.push(`durchgeschrieben ${rel(p)}`);
        },
        close: () => h.close(),
      };
    },
  });
  const danach = (zeile) => (assert.ok(log.includes(zeile), `${zeile} fehlt:\n${log.join("\n")}`), log.slice(log.indexOf(zeile) + 1, log.indexOf(zeile) + 3).sort());
  const erste = sitzungsAblage({ ordner: nutzer });
  await erste.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), (await erste.lesen()).marke);
  // Absturz. Die zweite Oberfläche meldet sich: autosave/ wandert nach autosave-vorher/1
  const zweite = sitzungsAblage({ ordner: nutzer });
  const l = await mitFsp(beobachten(), () => zweite.lesen());
  assert.deepEqual(danach("umbenannt autosave → autosave-vorher/1"), ["durchgeschrieben .", "durchgeschrieben autosave-vorher"], log.join("\n"));
  // Wiederherstellen: autosave-vorher/1 wird autosave/
  log.length = 0;
  const e = await mitFsp(beobachten(), () => zweite.entscheiden(l.angebot.kennung, "wiederherstellen"));
  assert.deepEqual(danach("umbenannt autosave-vorher/1 → autosave"), ["durchgeschrieben .", "durchgeschrieben autosave-vorher"], log.join("\n"));
  assert.deepEqual([textVon(unter(nutzer, "autosave", "projekt.3mf")), e.angebot, e.warnung], ["Stand A", null, undefined]);
  // Noch ein Absturz; diesmal scheitert das Durchschreiben nach dem Verschieben: verschoben ist es (neue Marke), die
  // Antwort sagt, dass der Datenträger es nicht bestätigt hat
  const dritte = sitzungsAblage({ ordner: nutzer });
  const l3 = await dritte.lesen();
  const e3 = await mitFsp(beobachten("EIO"), () => dritte.entscheiden(l3.angebot.kennung, "wiederherstellen"));
  assert.match(e3.warnung ?? "", /nicht bestätigt.*\(EIO\)/);
  assert.notEqual(e3.marke, l3.marke);
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand A");
});

await test("Sitzungsablage: Marke – jedes Melden und jedes Wiederherstellen gibt eine neue; ein Autosave oder Löschen mit veralteter Marke wird abgewiesen und ändert nichts", async () => {
  const nutzer = neuerOrdner();
  const erste = sitzungsAblage({ ordner: nutzer });
  await erste.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), (await erste.lesen()).marke);
  // Absturz. Die zweite Sitzung schreibt ihren Stand B und stellt dann A wieder her
  const zweite = sitzungsAblage({ ordner: nutzer });
  const l = await zweite.lesen();
  await zweite.schreiben(Buffer.from("Stand B"), sitzungInfo("B"), l.marke);
  const e = await zweite.entscheiden(l.angebot.kennung, "wiederherstellen");
  assert.notEqual(e.marke, l.marke, "Wiederherstellen gibt eine neue Marke");
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand A");
  // Ein Autosave von B, der vor dem Wiederherstellen begann, kommt zu spät: abgewiesen, A bleibt die einzige Sicherung
  await assert.rejects(() => zweite.schreiben(Buffer.from("Stand B, zu spät"), sitzungInfo("B"), l.marke), /veraltet/);
  await assert.rejects(() => zweite.loeschen(l.marke), /veraltet/);
  assert.deepEqual([textVon(unter(nutzer, "autosave", "projekt.3mf")), textVon(unter(nutzer, "autosave", "info.json"))], ["Stand A", sitzungInfo("A")]);
  assert.deepEqual(temps(unter(nutzer, "autosave")), []);
  // mit der neuen Marke geht es weiter
  await zweite.schreiben(Buffer.from("Stand A2"), sitzungInfo("A2"), e.marke);
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand A2");
  // Eine neue Oberfläche (Neuladen) gibt wieder eine neue Marke: was die alte noch schickt, ändert nichts
  const neu = await zweite.lesen();
  assert.ok(![l.marke, e.marke].includes(neu.marke));
  assert.equal(Buffer.from(neu.angebot.daten).toString(), "Stand A2", "der Autosave der alten Oberfläche wird angeboten");
  await assert.rejects(() => zweite.schreiben(Buffer.from("alte Oberfläche"), sitzungInfo("alt"), e.marke), /veraltet/);
  assert.equal(fs.existsSync(unter(nutzer, "autosave")), false);
  // Verwerfen lässt die Marke, wie sie ist
  assert.equal((await zweite.entscheiden(neu.angebot.kennung, "verwerfen")).marke, neu.marke);
});

await test("Sitzungsablage: zwei Entscheidungen über dieselbe Sicherung (auch gleichzeitig) – genau eine gilt, die andere scheitert mit „nicht mehr vorhanden“ statt still zu gelingen, und ändert nichts", async () => {
  // Nacheinander: erst wiederherstellen, dann verwerfen (und umgekehrt)
  for (const [erste, zweite] of [["wiederherstellen", "verwerfen"], ["verwerfen", "wiederherstellen"], ["verwerfen", "verwerfen"]]) {
    const nutzer = neuerOrdner();
    const a = sitzungsAblage({ ordner: nutzer });
    await a.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), (await a.lesen()).marke);
    const ablage = sitzungsAblage({ ordner: nutzer });
    const { angebot } = await ablage.lesen();
    const e = await ablage.entscheiden(angebot.kennung, erste);
    await assert.rejects(() => ablage.entscheiden(angebot.kennung, zweite), /nicht mehr vorhanden/, `${erste} → ${zweite}`);
    // was die erste Entscheidung hinterließ, bleibt: wiederhergestellt ist A der Autosave dieser Sitzung (mit derselben
    // Marke wie nach der Entscheidung), verworfen ist nichts mehr da
    assert.deepEqual([fs.existsSync(unter(nutzer, "autosave", "projekt.3mf")), fs.existsSync(unter(nutzer, "autosave-vorher"))], [erste === "wiederherstellen", false], `${erste} → ${zweite}`);
    await ablage.schreiben(Buffer.from("Stand A2"), sitzungInfo("A2"), e.marke); // die Marke gilt weiter
  }
  // Gleichzeitig: genau eine gelingt – die Platte passt zu der, die gelang
  for (let i = 0; i < 6; i++) {
    const nutzer = neuerOrdner();
    const a = sitzungsAblage({ ordner: nutzer });
    await a.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), (await a.lesen()).marke);
    const ablage = sitzungsAblage({ ordner: nutzer });
    const { angebot } = await ablage.lesen();
    const wahlen = i % 2 ? ["verwerfen", "wiederherstellen"] : ["wiederherstellen", "verwerfen"];
    const r = await Promise.allSettled(wahlen.map((w) => ablage.entscheiden(angebot.kennung, w)));
    const gelungen = wahlen.filter((_, j) => r[j].status === "fulfilled");
    assert.equal(gelungen.length, 1, r.map((x) => x.status).join(", "));
    assert.match(String(r.find((x) => x.status === "rejected").reason?.message), /nicht mehr vorhanden/);
    assert.equal(fs.existsSync(unter(nutzer, "autosave", "projekt.3mf")), gelungen[0] === "wiederherstellen", gelungen[0]);
  }
});

await test("Sitzungsablage: eine Entscheidung, die erst nach ihrer Frist an die Reihe kommt (die Ablage war mit einem Autosave belegt), ändert nichts und scheitert – die Oberfläche hat dann schon gemeldet, die Sicherung warte weiter; die Marke bleibt, und rechtzeitig gilt die Entscheidung", async () => {
  const nutzer = neuerOrdner();
  const a = sitzungsAblage({ ordner: nutzer });
  await a.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), (await a.lesen()).marke);
  // Absturz; die neue Ablage entscheidet mit kurzer Frist
  const ablage = sitzungsAblage({ ordner: nutzer, entscheidenFristMs: 50 });
  const { marke, angebot } = await ablage.lesen();
  const wartende = unter(nutzer, "autosave-vorher", angebot.kennung, "projekt.3mf");
  // Ein Autosave belegt die Ablage: jedes Umbenennen dauert 150 ms – die Entscheidung kommt erst nach ihm dran
  const langsam = { rename: (echt) => async (x, y) => (await new Promise((ok) => setTimeout(ok, 150)), echt(x, y)) };
  for (const wahl of ["verwerfen", "wiederherstellen"]) {
    const [s, e] = await mitFsp(langsam, () => Promise.allSettled([ablage.schreiben(Buffer.from(`Stand B vor ${wahl}`), sitzungInfo("B"), marke), ablage.entscheiden(angebot.kennung, wahl)]));
    assert.equal(s.status, "fulfilled", wahl);
    assert.deepEqual([e.status, e.reason?.code], ["rejected", "SITZUNG_ZU_SPAET"], wahl);
    assert.match(e.reason.message, /^zu lange gewartet \(über 50 ms\) – nichts geändert$/);
    assert.equal(textVon(wartende), "Stand A", `${wahl}: die Sicherung wartet weiter`);
    assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), `Stand B vor ${wahl}`, `${wahl}: der Autosave dieser Sitzung ist der eigene`);
  }
  // nichts wiederhergestellt: die Marke gilt weiter
  await ablage.schreiben(Buffer.from("Stand B2"), sitzungInfo("B2"), marke);
  // rechtzeitig: die Entscheidung gilt
  const e = await ablage.entscheiden(angebot.kennung, "verwerfen");
  assert.deepEqual([e.angebot, fs.existsSync(wartende), textVon(unter(nutzer, "autosave", "projekt.3mf"))], [null, false, "Stand B2"]);
});

await test("Sitzungsablage: neue Oberfläche (Neuladen) im selben Hauptprozess besitzt autosave/ erst nach dem Beiseitelegen – scheitert das (voller Datenträger), löscht und überschreibt sie den Autosave der vorigen nicht", async () => {
  const nutzer = neuerOrdner();
  const ablage = sitzungsAblage({ ordner: nutzer });
  await ablage.schreiben(Buffer.from("Stand der ersten Oberfläche"), sitzungInfo("eins"), (await ablage.lesen()).marke);
  const vorher = unter(nutzer, "autosave-vorher");
  await mitFsp({ mkdir: (echt) => async (p, ...r) => (p === vorher ? Promise.reject(fsFehler("ENOSPC")) : echt(p, ...r)) }, async () => {
    const zwei = await ablage.lesen();
    assert.equal(zwei.angebot, null);
    // „alles gespeichert“ der neuen, leeren Oberfläche: früher löschte das den Autosave der vorigen
    await assert.rejects(() => ablage.loeschen(zwei.marke), fehlerMit("ENOSPC"));
    await assert.rejects(() => ablage.schreiben(Buffer.from("Stand der zweiten"), sitzungInfo("zwei"), zwei.marke), fehlerMit("ENOSPC"));
  });
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand der ersten Oberfläche");
  // wieder Platz: beiseitegelegt und angeboten
  assert.equal(Buffer.from((await ablage.lesen()).angebot.daten).toString(), "Stand der ersten Oberfläche");
});

await test("Sitzungsablage: scheitert das Beiseitelegen des Autosaves der letzten Sitzung beim Melden einmal, löscht „Wiederherstellen“ ihn nicht – es legt ihn zuerst beiseite, beide Sicherungen bleiben, die jüngere wird als Nächste angeboten", async () => {
  const nutzer = neuerOrdner();
  // Eine ältere wartende Sicherung (A) und der Autosave der letzten Sitzung (B, jünger, nie gesichert)
  fs.mkdirSync(unter(nutzer, "autosave-vorher", "1"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave-vorher", "1", "projekt.3mf"), "Stand A (älter)");
  fs.mkdirSync(unter(nutzer, "autosave"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave", "projekt.3mf"), "Stand B (jünger, nie gesichert)");
  const ablage = sitzungsAblage({ ordner: nutzer });
  let ersten = true;
  const einmalEIO = { rename: (echt) => async (a, b) => (ersten ? ((ersten = false), Promise.reject(fsFehler("EIO"))) : echt(a, b)) };
  const l = await mitFsp(einmalEIO, () => ablage.lesen()); // das Beiseitelegen von B scheitert
  assert.equal(l.angebot.kennung, "1", "B liegt noch in autosave/, angeboten wird A");
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand B (jünger, nie gesichert)");
  const e = await ablage.entscheiden("1", "wiederherstellen");
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand A (älter)", "A ist jetzt der Autosave dieser Sitzung");
  assert.equal(e.angebot?.kennung, "2", "B wartet als Nächste");
  assert.equal(textVon(unter(nutzer, "autosave-vorher", "2", "projekt.3mf")), "Stand B (jünger, nie gesichert)", "der jüngere Autosave ist nicht verloren");
  // Scheitert das Beiseitelegen auch dann, scheitert die Entscheidung – und B bleibt, wo er ist
  const nutzer2 = neuerOrdner();
  fs.mkdirSync(unter(nutzer2, "autosave-vorher", "1"), { recursive: true });
  fs.writeFileSync(unter(nutzer2, "autosave-vorher", "1", "projekt.3mf"), "Stand A");
  fs.mkdirSync(unter(nutzer2, "autosave"), { recursive: true });
  fs.writeFileSync(unter(nutzer2, "autosave", "projekt.3mf"), "Stand B");
  const zwei = sitzungsAblage({ ordner: nutzer2 });
  await mitFsp({ rename: () => async () => Promise.reject(fsFehler("EIO")) }, async () => {
    assert.equal((await zwei.lesen()).angebot.kennung, "1");
    await assert.rejects(() => zwei.entscheiden("1", "wiederherstellen"), fehlerMit("EIO"));
  });
  assert.deepEqual([textVon(unter(nutzer2, "autosave", "projekt.3mf")), textVon(unter(nutzer2, "autosave-vorher", "1", "projekt.3mf"))], ["Stand B", "Stand A"], "nichts gelöscht");
});

await test("Sitzungsablage: holt „Wiederherstellen“ das beim Melden gescheiterte Beiseitelegen nach, gehört autosave/ danach dieser Sitzung – der nächste Autosave ersetzt den wiederhergestellten Stand, statt ihn noch einmal als Wiederherstellung abzulegen, „alles gespeichert“ räumt ihn weg; der Autosave der letzten Sitzung wartet weiter, ohne als „beim Wiederherstellen beiseitegelegt“ zu gelten", async () => {
  const nutzer = neuerOrdner();
  fs.mkdirSync(unter(nutzer, "autosave-vorher", "1"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave-vorher", "1", "projekt.3mf"), "Stand A (älter)");
  fs.mkdirSync(unter(nutzer, "autosave"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave", "projekt.3mf"), "Stand B (jünger, nie gesichert)");
  const ablage = sitzungsAblage({ ordner: nutzer });
  let ersten = true;
  const einmalEIO = { rename: (echt) => async (a, b) => (ersten ? ((ersten = false), Promise.reject(fsFehler("EIO"))) : echt(a, b)) };
  await mitFsp(einmalEIO, () => ablage.lesen()); // das Beiseitelegen von B scheitert
  const e = await ablage.entscheiden("1", "wiederherstellen");
  assert.deepEqual([e.angebot?.kennung, e.angebot?.beiseite], ["2", undefined], "B wartet als Autosave der letzten Sitzung");
  await ablage.schreiben(Buffer.from("Stand A2"), sitzungInfo("A2"), e.marke);
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand A2");
  assert.deepEqual(fs.readdirSync(unter(nutzer, "autosave-vorher")), ["2"], "der wiederhergestellte Stand wartet nicht noch einmal");
  await ablage.loeschen(e.marke);
  assert.equal(fs.existsSync(unter(nutzer, "autosave")), false, "alles gespeichert: der Autosave dieser Sitzung ist weg");
  assert.deepEqual([fs.readdirSync(unter(nutzer, "autosave-vorher")), textVon(unter(nutzer, "autosave-vorher", "2", "projekt.3mf"))], [["2"], "Stand B (jünger, nie gesichert)"]);
});

await test("Sitzungsablage: Lücke in den Nummern der wartenden Sicherungen (1 und 3): die neue Nummer ist die höchste plus eins – der Autosave der letzten Sitzung wird beiseitegelegt und die neue Sitzung kann schreiben", async () => {
  const nutzer = neuerOrdner();
  for (const nr of ["1", "3"]) {
    fs.mkdirSync(unter(nutzer, "autosave-vorher", nr), { recursive: true });
    fs.writeFileSync(unter(nutzer, "autosave-vorher", nr, "projekt.3mf"), `Stand ${nr}`);
  }
  fs.mkdirSync(unter(nutzer, "autosave"), { recursive: true });
  fs.writeFileSync(unter(nutzer, "autosave", "projekt.3mf"), "Stand der letzten Sitzung");
  const ablage = sitzungsAblage({ ordner: nutzer });
  const l = await ablage.lesen();
  assert.equal(fs.existsSync(unter(nutzer, "autosave", "projekt.3mf")), false, "autosave/ liegt noch da – nicht beiseitegelegt");
  assert.equal(textVon(unter(nutzer, "autosave-vorher", "4", "projekt.3mf")), "Stand der letzten Sitzung");
  assert.deepEqual([l.angebot.kennung, Buffer.from(l.angebot.daten).toString(), l.angebot.weitere], ["4", "Stand der letzten Sitzung", 2]);
  // das Schreiben der neuen Sitzung gelingt (wirft, wenn autosave/ ihr nicht gehört)
  await ablage.schreiben(Buffer.from("Stand der neuen Sitzung"), sitzungInfo("neu"), l.marke);
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand der neuen Sitzung");
  assert.deepEqual(["1", "3", "4"].map((nr) => textVon(unter(nutzer, "autosave-vorher", nr, "projekt.3mf"))), ["Stand 1", "Stand 3", "Stand der letzten Sitzung"]);
});

// ── Absturz: kill -9 zu zufälligen Zeitpunkten (fester Startwert) ────────────────────────────────────────────────
// mulberry32: klein, gut verteilt, bei gleichem Startwert dieselbe Folge
function zufall(startwert) {
  let a = startwert >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SELBST = fileURLToPath(import.meta.url);
const SUMME = { [sha(INHALT_A)]: "A", [sha(INHALT_B)]: "B" };
// In Worten, was im Ziel steht: „A“, „B“ oder der kaputte Stand
function zustandVon(ziel) {
  let d;
  try {
    d = fs.readFileSync(ziel);
  } catch (e) {
    return { ok: false, text: `fehlt (${e.code})` };
  }
  const wer = SUMME[sha(d)];
  if (wer) return { ok: true, text: wer };
  const a = d.reduce((s, b) => s + (b === 0x41), 0), b = d.reduce((s, x) => s + (x === 0x42), 0);
  return { ok: false, text: `${d.length} Byte (A hat ${INHALT_A.length}, B hat ${INHALT_B.length}): ${a}× Byte A, ${b}× Byte B, ${d.length - a - b}× anderes` };
}
// Startet das Kind (--kind …), wartet auf sein „bereit“ und tötet es nach `ms` mit kill -9
async function toeten(args, ms) {
  const kind = spawn(process.execPath, [SELBST, "--kind", ...args], { stdio: ["ignore", "pipe", "inherit"] });
  const ende = new Promise((ok) => kind.on("exit", (code, signal) => ok({ code, signal })));
  await new Promise((ok, nein) => {
    let aus = "";
    kind.stdout.on("data", (x) => (aus += x).includes("bereit") && ok());
    ende.then((e) => nein(new Error(`Kind endete vor „bereit“: ${JSON.stringify(e)}`)));
  });
  await new Promise((r) => setTimeout(r, ms));
  kind.kill("SIGKILL");
  const e = await ende;
  assert.equal(e.signal, "SIGKILL");
}
// Speichert in einer Schleife nach `ziel`, bis es getötet wird, und liefert den Zustand des Ziels danach
async function abbruch(art, ziel, ms) {
  await toeten([art, ziel], ms);
  return zustandVon(ziel);
}

const ABBRUECHE = 60;
await test(`Absturz: ${ABBRUECHE}× kill -9 mitten im Speichern (Zeitpunkte aus Startwert 20261116) – das Ziel ist jedes Mal vollständig A oder B; die Reste räumt das nächste Schreiben weg`, async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "projekt.3mf");
  const r = zufall(20261116);
  const zaehler = { A: 0, B: 0, mitRest: 0 };
  for (let i = 0; i < ABBRUECHE; i++) {
    const ms = Math.floor(r() * 40);
    const z = await abbruch("atomar", ziel, ms);
    assert.ok(z.ok, `Abbruch ${i + 1} nach ${ms} ms: Ziel ist kaputt – ${z.text}`);
    zaehler[z.text]++;
    if (temps(o).length) zaehler.mitRest++;
  }
  assert.equal(zaehler.A + zaehler.B, ABBRUECHE);
  // Die Abbrüche trafen wirklich ins Schreiben: sonst läge nie eine Temp-Datei herum
  assert.ok(zaehler.mitRest > 0, "kein Abbruch traf ein laufendes Schreiben");
  await atomar.atomarSchreiben(ziel, INHALT_A);
  assert.deepEqual(fs.readdirSync(o), ["projekt.3mf"], "Reste der getöteten Prozesse sind weg");
  assert.equal(zustandVon(ziel).text, "A");
  console.log(`  ${zaehler.A}× A, ${zaehler.B}× B, ${zaehler.mitRest}× lag eine Temp-Datei des getöteten Prozesses da`);
});

await test("Gegenprobe: derselbe Abbruch-Test gegen direktes writeFileSync aufs Ziel findet einen kaputten Stand", async () => {
  const o = neuerOrdner();
  const ziel = path.join(o, "projekt.3mf");
  const r = zufall(20261116);
  let kaputt = null;
  let i = 0;
  for (; i < 40 && !kaputt; i++) {
    const z = await abbruch("direkt", ziel, Math.floor(r() * 40));
    if (!z.ok) kaputt = z.text;
  }
  assert.ok(kaputt, "40 Abbrüche und kein kaputter Stand – der Abbruch-Test könnte dann auch atomar.cjs nichts nachweisen");
  console.log(`  nach ${i} Abbruch/Abbrüchen kaputt: ${kaputt}`);
});

const SITZUNGS_ABBRUECHE = 40;
await test(`Absturz der Sitzungsablage: ${SITZUNGS_ABBRUECHE}× kill -9 mitten in Autosave, Löschen, Beiseitelegen, Verwerfen und Wiederherstellen (die Vorgangsart je Abschuss in fester Folge, nur der Zeitpunkt streut) – jede Sicherung liegt vollständig und genau einmal da, und es fehlt nur, worüber entschieden wurde`, async () => {
  const nutzer = neuerOrdner();
  const journal = path.join(neuerOrdner(), "journal.txt");
  fs.writeFileSync(journal, "");
  const wartende = path.join(nutzer, "autosave-vorher");
  // Was auf der Platte liegt: Kennung → Ort. Jede Projektdatei muss vollständig sein, keine Kennung doppelt.
  const vorhanden = () => {
    const orte = [path.join(nutzer, "autosave"), ...(fs.existsSync(wartende) ? fs.readdirSync(wartende).map((x) => path.join(wartende, x)) : [])];
    const aus = new Map();
    for (const ort of orte) {
      const datei = path.join(ort, "projekt.3mf");
      if (!fs.existsSync(datei)) continue;
      const d = fs.readFileSync(datei);
      const id = kennungVon(d);
      assert.ok(d.equals(sicherung(id)), `${datei} ist unvollständig oder gemischt (${d.length} Byte, Kennung „${id.slice(0, 40)}“)`);
      assert.ok(!aus.has(id), `Sicherung ${id} liegt doppelt: ${aus.get(id)} und ${ort}`);
      aus.set(id, ort);
    }
    return aus;
  };
  const liste = (m) => [...m].sort().join(" ") || "nichts";
  // Modell aus dem Journal: was da sein muss (soll) und welche davon der Autosave der gerade laufenden Sitzung ist
  let soll = new Set();
  let laufend = null;
  let gelesen = 0;
  const zaehler = { schreiben: 0, loeschen: 0, verwerfen: 0, wiederherstellen: 0, melden: 0, mittendrin: 0 };
  // Die Vorgangsart je Abschuss steht fest: Lauf i trifft VORGANGSARTEN[i % 5] – nur der Zeitpunkt streut
  const r = zufall(20261117);
  for (let i = 0; i < SITZUNGS_ABBRUECHE; i++) {
    const art = VORGANGSARTEN[i % VORGANGSARTEN.length];
    // kurze Fristen häufiger: so fällt der Abbruch auch ins Beiseitelegen und in die ersten Entscheidungen
    await toeten(["sitzung", nutzer, journal, art], Math.floor(r() * r() * 40));
    const zeilen = fs.readFileSync(journal, "utf8").split("\n").filter(Boolean);
    let offen = null; // angefangen, aber nicht als fertig vermerkt: in diesen Vorgang fiel der Abbruch
    let versucht = false; // der Lauf hat die vorgesehene Vorgangsart begonnen (steht im Journal, bevor getötet wird)
    for (const z of zeilen.slice(gelesen)) {
      const [was, vorgang, id] = z.split(" ");
      if (was === "will") {
        offen = { art: vorgang, id };
        if (vorgang === art) versucht = true;
      } else {
        offen = null;
        zaehler[vorgang]++;
        if (vorgang === "melden") laufend = null; // der Autosave der Vorigen wartet jetzt – er bleibt im Soll
        else {
          // ersetzt bzw. gelöscht; beim Wiederherstellen wird er beiseitegelegt und bleibt
          if ((vorgang === "schreiben" || vorgang === "loeschen") && laufend) soll.delete(laufend);
          if (vorgang === "schreiben") soll.add((laufend = id));
          else if (vorgang === "loeschen") laufend = null;
          else if (vorgang === "verwerfen") soll.delete(id);
          else laufend = id; // wiederherstellen: die wartende ist jetzt der laufende Autosave
        }
      }
    }
    gelesen = zeilen.length;
    assert.ok(versucht, `Abbruch ${i + 1}: der Lauf hat „${art}“ nicht begonnen, bevor er getötet wurde`);
    // Der Vorgang, in den der Abbruch fiel, ist ganz geschehen oder gar nicht – alles andere steht fest
    const erlaubt = [liste(soll)];
    if (offen) {
      zaehler.mittendrin++;
      const danach = new Set(soll);
      if (offen.art === "verwerfen") danach.delete(offen.id);
      else if (offen.art !== "wiederherstellen" && offen.art !== "melden" && laufend) danach.delete(laufend);
      if (offen.art === "schreiben") danach.add(offen.id);
      erlaubt.push(liste(danach));
    }
    const da = vorhanden();
    assert.ok(erlaubt.includes(liste(da.keys())), `Abbruch ${i + 1} (${art})${offen ? ` mitten in „${offen.art}${offen.id ? ` ${offen.id}` : ""}“` : ""}: auf der Platte ${liste(da.keys())} – erwartet ${erlaubt.join(" oder ")}`);
    soll = new Set(da.keys());
    laufend = null; // die getötete Sitzung schreibt nichts mehr; ihr Autosave wird beim nächsten Start beiseitegelegt
  }
  // Jede Vorgangsart wurde gleich oft getroffen (feste Folge) – unabhängig davon, wie schnell die Rechner sind
  assert.equal(SITZUNGS_ABBRUECHE % VORGANGSARTEN.length, 0);
  // Zum Schluss ohne Absturz: alles Wartende lässt sich anbieten und verwerfen – danach liegt nichts mehr da
  const ablage = sitzungsAblage({ ordner: nutzer });
  const uebrig = [...soll].sort();
  const angeboten = [];
  for (let a = (await ablage.lesen()).angebot; a; a = (await ablage.entscheiden(a.kennung, "verwerfen")).angebot) angeboten.push(kennungVon(a.daten));
  assert.deepEqual(angeboten.sort(), uebrig, "angeboten wird genau, was noch da sein musste");
  assert.deepEqual([vorhanden().size, fs.existsSync(wartende), fs.existsSync(path.join(nutzer, "autosave"))], [0, false, false]);
  console.log(`  ${SITZUNGS_ABBRUECHE / VORGANGSARTEN.length} Abbrüche je Vorgangsart; vollständig gelaufen: ${zaehler.schreiben}× Autosave, ${zaehler.loeschen}× gelöscht, ${zaehler.melden}× gemeldet, ${zaehler.verwerfen}× verworfen, ${zaehler.wiederherstellen}× wiederhergestellt; ${zaehler.mittendrin} Abbrüche mitten in einem Vorgang, am Ende warteten ${uebrig.length}`);
});

// ── Platte wirklich voll: ENOSPC vom Kernel statt eines nachgebauten fs ─────────────────────────────────────────────
// Ein tmpfs von 1 MiB in eigenen Namensräumen (unshare, ohne besondere Rechte; nur der Kindprozess sieht es). Wo eigene
// Namensräume gesperrt sind (manche CI-Runner), läuft der Fall nicht – mit Hinweis; die Fehlertests über das
// nachgebaute fs/promises oben laufen überall.
const NAMENSRAEUME = LINUX && spawnSync("unshare", ["--user", "--map-root-user", "--mount", "true"], { stdio: "ignore" }).status === 0;
await test("Platte wirklich voll (tmpfs von 1 MiB, ENOSPC vom Kernel): Überschreiben, neue Datei und Autosave scheitern mit klarer Meldung – das Ziel und der vorige Autosave bleiben ganz, keine Temp-Reste, danach passt wieder, was vorher passte", async () => {
  if (!NAMENSRAEUME) return void console.log("  übersprungen: eigene Namensräume (unshare --user --mount) sind hier nicht erlaubt");
  const o = neuerOrdner();
  const r = spawnSync("unshare", ["--user", "--map-root-user", "--mount", "sh", "-c", 'mount -t tmpfs -o size=1m tmpfs "$1" && exec "$2" "$3" --kind voll "$1"', "sh", o, process.execPath, SELBST], { encoding: "utf8" });
  assert.equal(r.status, 0, `Kindprozess: ${r.stderr}`);
  const aus = JSON.parse(r.stdout.trim().split("\n").at(-1));
  const voll = "kein Platz mehr auf dem Datenträger (ENOSPC)";
  assert.deepEqual(aus.ueberschreiben, { code: "ENOSPC", ersetzt: false, meldung: `„projekt.3mf“ wurde nicht gespeichert: ${voll}. Die bisherige Datei ist unverändert.` });
  assert.equal(aus.zielUnveraendert, true, "die bisherige Datei ist nicht mehr dieselbe");
  assert.deepEqual(aus.resteNachUeberschreiben, [], "Temp-Reste nach dem Überschreiben");
  assert.deepEqual(aus.neu, { code: "ENOSPC", ersetzt: false, meldung: `„neu.3mf“ wurde nicht gespeichert: ${voll}. Es wurde nichts angelegt.` });
  assert.deepEqual([aus.neuDa, aus.resteNachNeu], [false, []], "bei einer neuen Datei entsteht etwas");
  assert.equal(aus.autosave?.code, "ENOSPC");
  assert.equal(aus.autosaveGanz, true, "der vorige Autosave (Projekt und Angaben) ist nicht mehr ganz");
  assert.deepEqual(aus.autosaveDateien, ["info.json", "projekt.3mf"]);
  assert.equal(aus.danach, null, `danach passt nicht mehr, was vorher passte: ${JSON.stringify(aus.danach)}`);
  // Draußen ist nichts davon zu sehen: das tmpfs lag nur im Namensraum des Kindes
  assert.deepEqual(fs.readdirSync(o), []);
});

// ── Sitzungsablage: Wiederherstellen neben einem eigenen Autosave, Nummernlücke, Angaben zur Sicherung ─────────────
await test("Sitzungsablage: Wiederherstellen, während die laufende Sitzung schon einen eigenen Autosave hat – er wird beiseitegelegt statt gelöscht, wartet danach als Wiederherstellung und ist als beiseitegelegt gekennzeichnet", async () => {
  const nutzer = neuerOrdner();
  const erste = sitzungsAblage({ ordner: nutzer });
  await erste.schreiben(Buffer.from("Stand gestern"), sitzungInfo("gestern"), (await erste.lesen()).marke);
  // Absturz; die zweite Sitzung entscheidet nicht, arbeitet weiter (eigener Autosave) und stellt dann doch wieder her
  const zweite = sitzungsAblage({ ordner: nutzer });
  const l = await zweite.lesen();
  await zweite.schreiben(Buffer.from("Stand heute"), sitzungInfo("heute"), l.marke);
  const e = await zweite.entscheiden(l.angebot.kennung, "wiederherstellen");
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand gestern");
  assert.deepEqual([Buffer.from(e.angebot.daten).toString(), e.angebot.info, e.angebot.kennung, e.angebot.beiseite], ["Stand heute", sitzungInfo("heute"), "2", true]);
  // Beim nächsten Start ist es eine gewöhnliche wartende Wiederherstellung
  const { angebot } = await sitzungsAblage({ ordner: nutzer }).lesen();
  assert.deepEqual([Buffer.from(angebot.daten).toString(), angebot.beiseite, angebot.weitere], ["Stand gestern", undefined, 1]);
  // Ohne eigenen Autosave bleibt es beim Bisherigen: nichts beiseitegelegt
  const dritte = sitzungsAblage({ ordner: nutzer });
  const l3 = await dritte.lesen();
  const e3 = await dritte.entscheiden(l3.angebot.kennung, "wiederherstellen");
  assert.equal(e3.angebot.beiseite, undefined);
});

await test("Sitzungsablage: liegen wartende Sicherungen mit einer Lücke in den Nummern (1 und 3), bekommt der liegengebliebene Autosave die nächste freie Nummer nach der höchsten (4) – und die neue Sitzung kann schreiben", async () => {
  const nutzer = neuerOrdner();
  for (const nr of ["1", "3"]) {
    fs.mkdirSync(unter(nutzer, "autosave-vorher", nr), { recursive: true });
    fs.writeFileSync(unter(nutzer, "autosave-vorher", nr, "projekt.3mf"), `Stand ${nr}`);
  }
  fs.mkdirSync(unter(nutzer, "autosave"));
  fs.writeFileSync(unter(nutzer, "autosave", "projekt.3mf"), "Stand der letzten Sitzung");
  const ablage = sitzungsAblage({ ordner: nutzer });
  const l = await ablage.lesen();
  assert.deepEqual([Buffer.from(l.angebot.daten).toString(), l.angebot.kennung, l.angebot.weitere], ["Stand der letzten Sitzung", "4", 2]);
  await ablage.schreiben(Buffer.from("Stand neu"), sitzungInfo("neu"), l.marke);
  assert.equal(textVon(unter(nutzer, "autosave", "projekt.3mf")), "Stand neu");
  assert.deepEqual(["1", "3", "4"].map((nr) => textVon(unter(nutzer, "autosave-vorher", nr, "projekt.3mf"))), ["Stand 1", "Stand 3", "Stand der letzten Sitzung"]);
});

await test("Sitzungsablage: bricht ein Autosave zwischen Projektdatei und Angaben ab, wird der neue Inhalt nicht mit den Angaben (Zeit, Objektzahl) des vorigen angeboten – die Angaben fehlen dann", async () => {
  const nutzer = neuerOrdner();
  const ablage = sitzungsAblage({ ordner: nutzer });
  const { marke } = await ablage.lesen();
  await ablage.schreiben(Buffer.from("Stand A"), sitzungInfo("A"), marke);
  // Der zweite Autosave schreibt die Projektdatei, dann scheitert das Einsetzen der Angaben (wie ein Absturz genau dort)
  const info = unter(nutzer, "autosave", "info.json");
  await mitFsp({ rename: (echt) => async (a, b) => (b === info ? Promise.reject(fsFehler("EIO")) : echt(a, b)) }, () => assert.rejects(() => ablage.schreiben(Buffer.from("Stand B"), sitzungInfo("B"), marke), fehlerMit("EIO")));
  const { angebot } = await sitzungsAblage({ ordner: nutzer }).lesen();
  assert.deepEqual([Buffer.from(angebot.daten).toString(), angebot.info], ["Stand B", null]);
});

await test("Sitzungsablage: zum Angebot die Änderungszeit der Datei unter dem gemerkten Pfad – fehlt die Datei oder der Pfad, fehlt sie auch", async () => {
  const nutzer = neuerOrdner();
  const datei = unter(nutzer, "halter.3mf");
  fs.writeFileSync(datei, "Projektdatei");
  const zeit = new Date("2026-11-22T09:15:00.000Z");
  fs.utimesSync(datei, zeit, zeit);
  for (const [pfad, soll] of [[datei, zeit.toISOString()], [unter(nutzer, "fehlt.3mf"), undefined], [null, undefined], ["relativ/halter.3mf", undefined]]) {
    const a = sitzungsAblage({ ordner: nutzer });
    await a.schreiben(Buffer.from("Stand"), JSON.stringify({ name: "Halter", pfad, zeit: "2026-11-21T10:00:00.000Z", objekte: 1 }), (await a.lesen()).marke);
    const b = sitzungsAblage({ ordner: nutzer });
    const { angebot } = await b.lesen();
    assert.equal(angebot.dateiZeit, soll, String(pfad));
    await b.entscheiden(angebot.kennung, "verwerfen");
  }
});

console.log(`\nAlle ${n} Atomar-Tests bestanden.`);
