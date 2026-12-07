// Atomar schreiben mit Durchschreiben – der eine Schreibweg des Hauptprozesses für Nutzerdaten (Projekt, Autosave,
// Sicherungskopien, Einstellungen, Regal, Exporte). Ablauf:
//   1. Temp-Datei im Zielordner anlegen (eindeutiger Name nach festem Muster, exklusiv, folgt keinem Verweis)
//   2. Inhalt schreiben, fsync der Datei, schließen
//   3. o.vorEinsetzen() – die neue Datei liegt vollständig und durchgeschrieben bereit (Sicherungskopien, letzte Prüfungen)
//   4. rename über das Ziel (o.exklusiv: harter Link, der an einem vorhandenen Ziel scheitert)
//   5. fsync des Ordners – erst damit übersteht der neue Name einen Stromausfall
// Ein Absturz (kill -9) in jedem Augenblick lässt das Ziel vollständig alt oder vollständig neu zurück, nie leer und nie
// gemischt. Scheitert etwas bis einschließlich Schritt 4 (voller Datenträger, keine Rechte …), bleibt das Ziel, wie es
// war, und die Temp-Datei ist wieder weg. Scheitert erst Schritt 5, trägt das Ziel schon den neuen, vollständigen
// Inhalt – der Fehler sagt das (fehler.atomar.ersetzt), weil der Datenträger ihn nicht bestätigt hat.
// Reste früherer Abstürze (Temp-Dateien dieses Musters, deren Schreiber nicht mehr läuft – sein Name sagt, wer es war)
// räumt jedes Schreiben in denselben Ordner weg, dazu resteAufraeumen() beim Start – nur das eigene Muster und nur von
// hier (gleiche Herkunft), nie fremde Dateien.
// Kein Electron-Import: Hauptprozess und Tests (scripts/atomar-test.mjs) rufen dieselben Funktionen; mitFs() nimmt ein
// anderes fs/promises entgegen (Fehler an jeder Stelle nachstellen; auch /proc/<pid> wird darüber gelesen) und
// wahlweise, wer dieser Prozess ist (kennungLesen).
"use strict";
const { tr } = require("./sprache.cjs");

const { constants: K, readFileSync, readlinkSync } = require("node:fs");
const fsVorgabe = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

// .formwerk-<pid>-<Herkunft>-<Systemstart>-<Start-Takte>-<12 Hex>.tmp – unabhängig vom Zielnamen (der darf bis 255 Byte
// lang sein, ein Anhang daran sprengte die Grenze). Der Name sagt, wer schreibt: Prozessnummer; Herkunft (8 Hex eines
// Hashs aus Maschinenkennung und PID-Namensraum: welcher Rechner, in welcher Sicht auf die Prozessnummern); Systemstart
// (die ersten 8 Hex der boot_id) und Start-Takte des Prozesses (/proc/self/stat Feld 22, Takte seit dem Systemstart).
// Eine Nummer allein wird neu vergeben und gilt nur in ihrem PID-Namensraum; mit Herkunft, Systemstart und Start-Takten
// lässt sich ein lebender Schreiber ohne Uhr von einem Rest unterscheiden – Zeitstempel (ctime, mtime, btime) zählen
// nicht, die Uhr darf springen. Eine Datei anderer Herkunft (ein zweiter Rechner am selben Netzlaufwerk, ein Container
// mit eigenen Prozessnummern) bleibt immer stehen: was ihre Nummer hier bedeutet, lässt sich nicht sagen.
const TEMP_MUSTER = /^\.formwerk-([1-9]\d{0,9})-([0-9a-f]{8})-([0-9a-f]{8})-(0|[1-9]\d{0,19})-([0-9a-f]{12})\.tmp$/;
// Älteres Muster (frühere Versionen; und ohne ermittelbare Herkunft oder lesbares /proc): nur die Prozessnummer
const TEMP_MUSTER_ALT = /^\.formwerk-([1-9]\d{0,9})-([0-9a-f]{12})\.tmp$/;
// Start-Takte aus dem Inhalt von /proc/<pid>/stat („pid (name) zustand …“: der Name darf Leerzeichen und Klammern
// enthalten – gezählt wird nach der letzten „)“; felder[0] ist Feld 3, Feld 22 also felder[19]) – als Text, ohne
// Rundung; null, wenn es nicht passt
function startTakte(stat) {
  const t = String(stat).slice(String(stat).lastIndexOf(")") + 2).split(" ")[19];
  return typeof t === "string" && /^(0|[1-9]\d{0,19})$/.test(t) ? t : null;
}
const herkunftAus = (maschine, namensraum) => crypto.createHash("sha256").update(`${maschine}\n${namensraum}`).digest("hex").slice(0, 8);
// Wer dieser Prozess ist → { herkunft, boot, takte }: Herkunft aus Maschinenkennung (/etc/machine-id, sonst
// /var/lib/dbus/machine-id) und PID-Namensraum (/proc/self/ns/pid), Systemstart, Start-Takte. null, wenn sich etwas
// davon nicht lesen lässt (kein Linux, /proc gesperrt, keine Maschinenkennung) – dann gilt das ältere Muster.
// lesen(pfad) → Text, verweis(pfad) → Ziel des Verweises (Tests reichen eigene herein)
function kennungLesen(lesen = (p) => readFileSync(p, "utf8"), verweis = (p) => readlinkSync(p)) {
  const versuch = (f) => {
    try {
      return String(f()).trim();
    } catch {
      return "";
    }
  };
  let maschine = null;
  for (const p of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
    const id = versuch(() => lesen(p));
    // 32 Hex – „uninitialized“ (systemd beim ersten Start) oder eine leere Datei ist keine Kennung
    if (/^[0-9a-f]{32}$/.test(id)) {
      maschine = id;
      break;
    }
  }
  const namensraum = versuch(() => verweis("/proc/self/ns/pid"));
  const boot = versuch(() => lesen("/proc/sys/kernel/random/boot_id")).replace(/-/g, "").slice(0, 8);
  const takte = startTakte(versuch(() => lesen("/proc/self/stat")));
  if (!maschine || !/^pid:\[\d+\]$/.test(namensraum) || !/^[0-9a-f]{8}$/.test(boot) || takte === null) return null;
  return { herkunft: herkunftAus(maschine, namensraum), boot, takte };
}
// Einmal gelesen – das ändert sich nicht, solange der Prozess läuft
let selbstGelesen = false;
let selbstKennung = null;
function selbst() {
  if (!selbstGelesen) {
    selbstGelesen = true;
    selbstKennung = kennungLesen();
  }
  return selbstKennung;
}
function tempName(ich) {
  const zufall = crypto.randomBytes(6).toString("hex");
  return ich ? `.formwerk-${process.pid}-${ich.herkunft}-${ich.boot}-${ich.takte}-${zufall}.tmp` : `.formwerk-${process.pid}-${zufall}.tmp`;
}
// Dateisysteme ohne harte Links (FAT, exFAT, manche Netz- und FUSE-Laufwerke)
const OHNE_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS", "EMLINK"]);
// Ordner lassen sich nicht überall öffnen oder durchschreiben (Windows, manche Netzlaufwerke): dann bleibt es beim
// Umbenennen. Darunter auch EACCES/EPERM beim Öffnen: ein Ordner mit Schreib-, aber ohne Leserecht (Ablageordner
// „-wx“) lässt Umbenennen zu, aber kein Öffnen zum Durchschreiben – auf keinem Weg. Als Fehler gemeldet, ließe sich
// dort nie speichern; die Datei ist vollständig eingesetzt, unbestätigt bleibt nur der Name im Ordner. Ein Sonderfall,
// den Formwerk selbst nie anlegt. Alles andere (EIO, ENOSPC …) ist ein echter Schreibfehler.
const ORDNER_OHNE_FSYNC = new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EBADF", "EISDIR", "EPERM", "EACCES"]);
const NICHT_FOLGEN = K.O_NOFOLLOW ?? 0;

// Temp-Dateien, an denen dieser Prozess gerade schreibt – das Aufräumen lässt sie stehen. Am globalen Symbol, damit
// auch ein zweites Mal geladenes Modul (Tests leeren den Modul-Cache) dieselbe Liste sieht.
const AKTIV = (globalThis[Symbol.for("formwerk.atomar.aktiv")] ??= new Set());
// Einsetzen ohne harte Links (exklusivEinsetzen): je Zielpfad eine Kette – Nachsehen und Umbenennen zweier
// gleichzeitiger Schreibvorgänge laufen nacheinander, sonst sähen beide den Namen frei und der zweite ersetzte den
// ersten. Prozessweit (am globalen Symbol wie AKTIV, für jede mitFs-Instanz). Der Schlüssel (sperrSchluessel in mitFs)
// nennt den Elternordner, wie er wirklich heißt – zwei Wege zum selben Ordner (ein Verweis darauf) sind dieselbe
// Sperre –, und ist ohne Groß/Klein und in einer Unicode-Form: gerade Dateisysteme ohne harte Links (FAT, exFAT)
// unterscheiden „Teil.stl“ und „teil.stl“ nicht – auf anderen kostet das höchstens eine Wartezeit.
const SPERREN = (globalThis[Symbol.for("formwerk.atomar.sperren")] ??= new Map());
function nacheinanderFuer(schluessel, f) {
  const p = (SPERREN.get(schluessel) ?? Promise.resolve()).then(f);
  const fertig = p.then(
    () => {},
    () => {},
  );
  SPERREN.set(schluessel, fertig);
  void fertig.then(() => SPERREN.get(schluessel) === fertig && SPERREN.delete(schluessel));
  return p;
}
// Ordner, deren Durchschreiben nach dem Anlegen eines Unterordners scheiterte: dessen Name darin ist unbestätigt.
// Prozessweit vorgemerkt (am globalen Symbol wie AKTIV), wie der Ordner wirklich heißt (kanonisch in mitFs) – jedes
// spätere ordnerAnlegen darunter holt ihn nach, und jedes gelungene Durchschreiben eines Ordners bestätigt ihn
// (ordnerDurchschreiben).
const UNBESTAETIGT = (globalThis[Symbol.for("formwerk.atomar.unbestaetigt")] ??= new Set());

function prozessLebt(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM"; // es gibt ihn, er gehört nur jemand anderem
  }
}

// Grund eines Schreibfehlers in Worten – für Meldungen an den Nutzer (main.cjs, fernsteuerung.cjs, sicherungen.cjs).
// Erst beim ersten Gebrauch gebildet: main.cjs lädt dieses Modul, bevor die Sprache feststeht (sprache.cjs).
let gruendeFest = null;
const gruende = () => (gruendeFest ??= Object.freeze({
  ENOSPC: tr("kein Platz mehr auf dem Datenträger"),
  EDQUOT: tr("das Speicherkontingent ist erschöpft"),
  EACCES: tr("keine Schreibrechte für den Ordner oder die Datei"),
  EPERM: tr("das Schreiben ist hier nicht erlaubt"),
  EROFS: tr("der Datenträger ist schreibgeschützt"),
  EIO: tr("Schreibfehler des Datenträgers"),
  ENOENT: tr("den Ordner gibt es nicht (mehr)"),
  ENOTDIR: tr("der Ordner ist kein Ordner"),
  EISDIR: tr("unter diesem Namen liegt ein Ordner"),
  ENAMETOOLONG: tr("der Dateiname ist zu lang"),
  EBUSY: tr("die Datei ist gerade in Benutzung"),
  ETXTBSY: tr("die Datei ist gerade in Benutzung"),
  EMFILE: tr("zu viele offene Dateien"),
  ENFILE: tr("zu viele offene Dateien"),
  EEXIST: tr("die Datei gibt es schon"),
}));
function fehlerGrund(fehler) {
  const code = typeof fehler?.code === "string" ? fehler.code : "";
  const g = gruende();
  const wort = Object.hasOwn(g, code) ? g[code] : null;
  if (wort) return `${wort} (${code})`;
  return String(fehler?.message ?? fehler).slice(0, 300);
}

// Meldung zu einem gescheiterten atomarSchreiben: welche Datei, warum – und was jetzt am Ziel liegt
async function schreibMeldung(ziel, fehler) {
  const name = `„${path.basename(ziel)}“`;
  const grund = fehlerGrund(fehler);
  if (fehler?.atomar?.ersetzt) return tr`${name} ist geschrieben, aber der Datenträger hat das Speichern nicht bestätigt: ${grund}. Bitte noch einmal speichern – am besten an einen anderen Ort.`;
  const da = await fsVorgabe.lstat(ziel).then(() => true, () => false);
  return tr`${name} wurde nicht gespeichert: ${grund}. ${da ? tr("Die bisherige Datei ist unverändert.") : tr("Es wurde nichts angelegt.")}`;
}

// kennung: wer dieser Prozess ist (Vorgabe: einmal gelesen, kennungLesen) – Tests stellen eine andere oder keine nach
function mitFs(fs, kennung = selbst) {
  // Temp-Datei exklusiv anlegen und als „in Arbeit“ merken → { name, pfad, datei }
  async function tempAnlegen(ordner, modus) {
    for (let versuch = 0; ; versuch++) {
      const name = tempName(kennung());
      AKTIV.add(name);
      try {
        const datei = await fs.open(path.join(ordner, name), K.O_WRONLY | K.O_CREAT | K.O_EXCL | NICHT_FOLGEN, modus);
        return { name, pfad: path.join(ordner, name), datei };
      } catch (e) {
        AKTIV.delete(name);
        if (e?.code !== "EEXIST" || versuch >= 4) throw e;
      }
    }
  }

  // Unter einem eigenen Temp-Namen im Ordner arbeiten (z. B. harter Link für eine Sicherungskopie): f(pfad) legt die
  // Datei selbst an; danach ist der Name wieder frei – was f nicht umbenannt hat, wird gelöscht
  async function mitTemp(ordner, f) {
    const name = tempName(kennung());
    const pfad = path.join(ordner, name);
    AKTIV.add(name);
    try {
      return await f(pfad);
    } finally {
      await fs.unlink(pfad).catch(() => {});
      AKTIV.delete(name);
    }
  }

  // Wie das Betriebssystem einen Pfad auflöst (realpath auf den Pfad wie angegeben: erst die Verweise, dann „..“ –
  // /basis/link/.. ist der Ordner über dem Ziel des Verweises, nicht /basis); lässt er sich nicht auflösen, wie
  // angegeben. Vormerkungen (UNBESTAETIGT) und Sperren (SPERREN) gelten so dem Ordner, nicht dem Weg dorthin
  async function kanonisch(p) {
    try {
      return await fs.realpath(p);
    } catch {
      return path.resolve(p);
    }
  }

  // Ohne Fehler zurück heißt: alles darin ist bestätigt – auch ein vorgemerkter Ordner (UNBESTAETIGT)
  async function ordnerDurchschreiben(ordner) {
    if (process.platform === "win32") return; // dort lässt sich ein Ordner nicht öffnen
    const bestaetigt = async () => {
      if (UNBESTAETIGT.size) UNBESTAETIGT.delete(await kanonisch(ordner));
    };
    let h;
    try {
      h = await fs.open(ordner, K.O_RDONLY | (K.O_DIRECTORY ?? 0));
    } catch (e) {
      if (!ORDNER_OHNE_FSYNC.has(e?.code)) throw e;
      await bestaetigt();
      return;
    }
    try {
      await h.sync();
    } catch (e) {
      if (!ORDNER_OHNE_FSYNC.has(e?.code)) throw e;
    } finally {
      await h.close().catch(() => {});
    }
    await bestaetigt();
  }

  // Ordner samt fehlenden Eltern anlegen – Ebene für Ebene von oben, nach jeder neuen (auch einer, die inzwischen ein
  // anderer angelegt hat) ihr Elternordner durchgeschrieben: sonst überstünde zwar der Inhalt einen Stromausfall, nicht
  // aber der Ordner, in dem er liegt. Dazu bei jedem Aufruf der Elternordner der letzten Ebene, auch wenn es sie schon
  // gibt. Angelegtes bleibt stehen, auch wenn das Durchschreiben scheitert: ein Zurücknehmen (rmdir) träfe einen Ordner,
  // den inzwischen ein anderer benutzt. Stattdessen bleibt der Elternordner vorgemerkt (UNBESTAETIGT), und jeder spätere
  // Aufruf darunter holt ihn nach, bevor er Erfolg meldet – auch wenn er die Ebene darunter schon vorfindet (/basis/a/b,
  // als a angelegt wurde, scheiterte /basis: beim nächsten Mal steht a, angelegt wird nur b – /basis bleibt trotzdem
  // nicht unbestätigt), und über welchen Weg auch immer (/alias → /basis). Echte Fehler (EIO, ENOSPC …) kommen an; wo
  // sich Ordner nicht durchschreiben lassen (ORDNER_OHNE_FSYNC), ist das keiner. Zwischenebenen, die vor dem Aufruf
  // schon standen und nicht vorgemerkt sind, gelten als bestätigt.
  async function ordnerAnlegen(ordner) {
    const ziel = path.resolve(ordner);
    const keinOrdner = (o) => Object.assign(new Error(tr`ENOTDIR: kein Ordner, ${o}`), { code: "ENOTDIR" });
    const fehlen = [];
    for (let o = ziel; ; ) {
      try {
        if (!(await fs.stat(o)).isDirectory()) throw keinOrdner(o);
        break;
      } catch (e) {
        if (e?.code !== "ENOENT") throw e;
      }
      fehlen.unshift(o);
      const eltern = path.dirname(o);
      if (eltern === o) break;
      o = eltern;
    }
    // Elternordner durchschreiben; scheitert es, bleibt er vorgemerkt – wie er wirklich heißt
    const bestaetigen = async (o) => {
      try {
        await ordnerDurchschreiben(o);
      } catch (e) {
        UNBESTAETIGT.add(await kanonisch(o));
        throw e;
      }
    };
    for (const o of fehlen) {
      try {
        await fs.mkdir(o);
      } catch (e) {
        if (e?.code !== "EEXIST") throw e;
        if (!(await fs.stat(o)).isDirectory()) throw keinOrdner(o); // inzwischen angelegt – aber als Datei
      }
      await bestaetigen(path.dirname(o));
    }
    if (!fehlen.includes(ziel)) await bestaetigen(path.dirname(ziel));
    // Vorgemerktes über dem Ziel nachholen, auch aus früheren Aufrufen: scheitert es, ist auch dieser Aufruf nicht
    // bestätigt (der Name auf dem Weg dorthin fehlt vielleicht nach einem Stromausfall); gibt es ihn nicht mehr, ist
    // nichts zu bestätigen. Was über dem Ziel liegt, steht vor jedem Warten fest (beide, wie sie wirklich heißen): einen
    // vorgemerkten Ordner anderswo (ein Netzlaufwerk, das hängt) fasst dieser Aufruf nicht an – er bleibt vorgemerkt, bis
    // ein Aufruf darunter ihn braucht oder ein Durchschreiben ihn bestätigt
    if (!UNBESTAETIGT.size) return;
    const wirklich = await kanonisch(ziel);
    for (const o of [...UNBESTAETIGT].filter((o) => wirklich.startsWith(o === path.parse(o).root ? o : o + path.sep))) {
      try {
        await ordnerDurchschreiben(o);
      } catch (e) {
        if (e?.code !== "ENOENT") throw e;
        UNBESTAETIGT.delete(o);
      }
    }
  }

  // Schlüssel der Sperre beim Einsetzen ohne harte Links (SPERREN): der Elternordner, wie er wirklich heißt (kanonisch,
  // vom Pfad wie angegeben: /basis/link/../teil.stl liegt im Ordner über dem Ziel des Verweises), dahinter der Name;
  // ohne Groß/Klein, NFC
  async function sperrSchluessel(ziel) {
    return path.join(await kanonisch(path.dirname(ziel)), path.basename(ziel)).normalize("NFC").toLowerCase();
  }

  // Ohne Ersetzen: harter Link – scheitert mit EEXIST, wenn es das Ziel (auch als Verweis) schon gibt, ohne Lücke
  // zwischen Prüfen und Anlegen. Dateisysteme ohne harte Links: nachsehen, dann umbenennen – in diesem Prozess je
  // Zielpfad nacheinander (SPERREN, auch über verschiedene Wege zum selben Ordner), zwei gleichzeitige
  // Schreibvorgänge hier ersetzen einander also nie. Unter dem
  // Zielnamen liegt so bis zum Einsetzen nichts (eine leere Reservierung bliebe nach einem Absturz stehen und sähe aus
  // wie eine fertige Datei). Bekannte Grenze über Prozesse hinweg: Formwerk läuft als eine Instanz (Einzelinstanz-
  // Sperre, main.cjs); entsteht das Ziel genau zwischen Nachsehen und Umbenennen durch ein anderes Programm, ersetzt
  // das Umbenennen es – ohne harte Links gibt Node kein Einsetzen ohne Ersetzen her (renameat2 mit RENAME_NOREPLACE).
  async function exklusivEinsetzen(tmp, ziel) {
    try {
      await fs.link(tmp, ziel);
      return;
    } catch (e) {
      if (!OHNE_LINKS.has(e?.code)) throw e;
    }
    await nacheinanderFuer(await sperrSchluessel(ziel), async () => {
      let da = true;
      try {
        await fs.lstat(ziel);
      } catch (e) {
        if (e?.code !== "ENOENT") throw e; // unklar: lieber nicht einsetzen
        da = false;
      }
      if (da) throw Object.assign(new Error(tr`EEXIST: Datei existiert schon, ${ziel}`), { code: "EEXIST", path: ziel });
      await fs.rename(tmp, ziel);
    });
  }

  /**
   * Schreibt `daten` (Buffer, Uint8Array oder Text) atomar und durchgeschrieben nach `ziel`.
   * o.modus          Rechte einer neuen Datei (Vorgabe 0o666, die umask gilt)
   * o.rechteErhalten Vorgabe true: ersetzt das Schreiben eine normale Datei, behält die neue deren Rechte
   * o.exklusiv       nie ersetzen: gibt es das Ziel schon, scheitert das Schreiben mit EEXIST
   * o.vorEinsetzen   async () => … läuft, wenn die neue Datei vollständig bereitliegt, direkt vor dem Einsetzen;
   *                  wirft es, bleibt das Ziel unverändert
   * Fehler tragen fehler.atomar = { stufe, ersetzt }: ersetzt = false heißt „Ziel unverändert“.
   */
  async function atomarSchreiben(ziel, daten, o = {}) {
    const ordner = path.dirname(ziel);
    let rechte = null;
    if (o.rechteErhalten !== false) {
      const st = await fs.lstat(ziel).catch(() => null);
      if (st?.isFile()) rechte = st.mode & 0o777;
    }
    const neuModus = o.modus ?? 0o666;
    let stufe = "anlegen";
    let ersetzt = false;
    let temp = null;
    try {
      temp = await tempAnlegen(ordner, rechte ?? neuModus);
      const { datei } = temp;
      let fehler = null;
      try {
        stufe = "schreiben";
        await datei.writeFile(daten);
        // die Rechte der bisherigen Datei genau (open() zieht die umask ab); wo das nicht geht (FAT), ist es egal
        if (rechte !== null) await datei.chmod(rechte).catch(() => {});
        stufe = "durchschreiben";
        await datei.sync();
      } catch (e) {
        fehler = e;
      }
      try {
        await datei.close();
      } catch (e) {
        fehler ??= e;
      }
      if (fehler) throw fehler;
      stufe = "vorher";
      if (o.vorEinsetzen) await o.vorEinsetzen();
      stufe = "einsetzen";
      if (o.exklusiv) await exklusivEinsetzen(temp.pfad, ziel);
      else await fs.rename(temp.pfad, ziel);
      ersetzt = true;
      stufe = "ordner";
      await ordnerDurchschreiben(ordner);
    } catch (e) {
      if (e && typeof e === "object" && Object.isExtensible(e)) e.atomar = { stufe, ersetzt };
      throw e;
    } finally {
      if (temp) {
        await fs.unlink(temp.pfad).catch(() => {}); // nach dem Umbenennen ist sie schon weg, nach dem Link noch da
        AKTIV.delete(temp.name);
      }
    }
    await resteAufraeumen(ordner);
  }

  // Start-Takte eines Prozesses (/proc/<pid>/stat Feld 22) – null, wenn es ihn nicht gibt oder /proc nicht lesbar ist
  // (hidepid, kein Linux)
  async function prozessTakte(pid) {
    try {
      return startTakte(await fs.readFile(`/proc/${pid}/stat`, "utf8"));
    } catch {
      return null;
    }
  }

  // Ist die Temp-Datei mit diesem Namen (TEMP_MUSTER bzw. TEMP_MUSTER_ALT) ein Rest, an dem niemand mehr schreibt?
  async function istRest(neu, alt) {
    if (!neu) return !prozessLebt(Number(alt[1])); // älteres Muster: ohne Start-Takte ist nur ein toter Schreiber sicher weg
    const [, nummer, herkunft, boot, takte] = neu;
    const ich = kennung();
    // Andere Herkunft – oder die eigene ist nicht zu ermitteln: Nummer und Start-Takte gelten in einer anderen Sicht
    // (anderer Rechner, anderer PID-Namensraum); ob ihr Schreiber lebt, lässt sich von hier nicht sagen
    if (!ich || herkunft !== ich.herkunft) return false;
    if (boot !== ich.boot) return true; // aus einem früheren Systemstart
    const pid = Number(nummer);
    if (!prozessLebt(pid)) return true;
    const jetzt = await prozessTakte(pid);
    if (jetzt === null) return false; // wem die Nummer jetzt gehört, ist unklar
    // andere Start-Takte: die Nummer gehört inzwischen einem anderen Prozess. Gleiche: der Schreiber lebt – außer es
    // ist dieser Prozess selbst, der gerade nicht daran schreibt (AKTIV prüft der Aufrufer)
    return jetzt !== takte || pid === process.pid;
  }

  /**
   * Löscht verwaiste Temp-Dateien dieses Moduls in `ordner` und liefert ihre Namen. Verwaist ist eine normale Datei
   * mit dem Namen .formwerk-<pid>-<Herkunft>-<Systemstart>-<Start-Takte>-<hex>.tmp und der eigenen Herkunft, an der
   * dieser Prozess nicht gerade schreibt,
   *   - aus einem anderen Systemstart oder
   *   - deren Prozess nicht mehr lebt oder
   *   - unter deren Nummer ein Prozess mit anderen Start-Takten läuft (Nummer neu vergeben) oder
   *   - deren Nummer und Start-Takte die eigenen sind.
   * Eine andere Herkunft bleibt immer, ebenso jede Datei mit Herkunft, solange sich die eigene nicht ermitteln lässt.
   * Lässt sich nicht lesen, wem die Nummer gehört (/proc), bleibt sie. Im älteren Muster .formwerk-<pid>-<hex>.tmp ist
   * nur die Datei eines toten Prozesses ein Rest. Alles andere bleibt liegen; wirft nie.
   */
  async function resteAufraeumen(ordner) {
    let namen;
    try {
      namen = await fs.readdir(ordner);
    } catch {
      return [];
    }
    const weg = [];
    for (const name of namen) {
      if (typeof name !== "string" || AKTIV.has(name)) continue;
      const neu = TEMP_MUSTER.exec(name);
      const alt = neu ? null : TEMP_MUSTER_ALT.exec(name);
      if (!neu && !alt) continue;
      const pfad = path.join(ordner, name);
      try {
        const st = await fs.lstat(pfad);
        if (!st.isFile()) continue; // nie Ordner, Verweise oder Geräte
        if (!(await istRest(neu, alt)) || AKTIV.has(name)) continue;
        await fs.unlink(pfad);
        weg.push(name);
      } catch {
        /* inzwischen weg oder nicht löschbar – Aufräumen ist Pflege */
      }
    }
    return weg;
  }

  return { atomarSchreiben, resteAufraeumen, mitTemp, ordnerAnlegen, ordnerDurchschreiben, prozessTakte };
}

module.exports = { ...mitFs(fsVorgabe), mitFs, kennungLesen, fehlerGrund, schreibMeldung, TEMP_MUSTER, TEMP_MUSTER_ALT, OHNE_LINKS };
